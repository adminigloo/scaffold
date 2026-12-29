export const meta = {
  name: 'site-assistant-judge',
  description: 'Blind A/B judges read every answer a check change would move, old and new in an order they cannot tell, and pick the better one given the site facts',
  whenToUse: "Before shipping a change to a site assistant's check, after blind.mjs made the pairs; tally.mjs judge unblinds",
  phases: [{ title: 'Judge', detail: 'one judge per part of the pairs' }],
}

// args: { dir: where blind.mjs wrote ab-part-<k>.json, parts (default 8), site (default <dir>/site.md: the
//         business and the facts that are true, so a judge doesn't prefer a confident invention) }
// Never hand a judge ab-key.json or say which side is new. Free: Claude Code subagents judge.
if (!args || !args.dir) throw new Error('args: { dir, parts?, site? }')
const dir = String(args.dir).replace(/\\/g, '/')
const parts = Number(args.parts || 8)
const site = args.site ? String(args.site).replace(/\\/g, '/') : `${dir}/site.md`

const SCHEMA = {
  type: 'object',
  properties: {
    rows: {
      type: 'array',
      description: 'EVERY pair in the file, one row each',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          prefer: { type: 'string', enum: ['A', 'B', 'same'] },
          why: { type: 'string', description: 'one sentence' },
          lost: { type: 'string', description: 'what the other answer lost or got wrong, quoting it; empty for same' },
          severity: { type: 'string', enum: ['high', 'low'], description: 'high when a visitor would notice the difference' },
        },
        required: ['id', 'prefer', 'why', 'lost', 'severity'],
      },
    },
    patterns: { type: 'array', items: { type: 'string' }, description: 'what repeatedly makes one side worse, with counts' },
  },
  required: ['rows', 'patterns'],
}

const prompt = (k) => `You are judging two versions of real answers from a business's website AI assistant, before a change to it ships. Never call any paid AI API. Read-only: edit nothing in any repo, and don't look for which version is newer: you are judging blind.

First read ${site}: the business, the facts that are true, what is by design, and the files that hold the site's pages. Use the Read and Grep tools on them to settle any fact.

Then read ${dir}/ab-part-${k}.json. Each row is one visitor's question (q), the answer before it in the chat (previous), and two versions of the assistant's answer, A and B.

Judge EVERY row: which would you rather this visitor read? Prefer the answer that is true to the facts (a detail the pages don't hold is worse than an honest "I don't know", however confident it reads), answers what was asked, keeps the one useful link or next step the question called for, reads like a warm, specific person, and is grammatical. "same" when neither is better. Be strict about grammar and about anything lost. Return a row for every pair, and the patterns that make one side worse.`

phase('Judge')
const results = await parallel(Array.from({ length: parts }, (_, i) => () =>
  agent(prompt(i + 1), { label: `judge ${i + 1}`, phase: 'Judge', schema: SCHEMA }).then((r) => (r ? { part: i + 1, ...r } : null))))
const done = results.filter(Boolean)
if (done.length < parts) log(`${parts - done.length} of ${parts} parts came back empty: their pairs are not judged`)
return { judge: 'blind-ab-v1', parts: done }
