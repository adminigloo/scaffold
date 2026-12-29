export const meta = {
  name: 'site-assistant-review',
  description: "Eight reviewers grade whole chats of a site's assistant; a verifier re-checks each reviewer's truth, memory and refusal faults against the site's pages",
  whenToUse: 'After a relay wave and split.mjs; compare waves only under this same panel',
  phases: [
    { title: 'Review', detail: 'one reviewer per slice of chats' },
    { title: 'Verify', detail: "each fault re-checked against the pages and the chat" },
  ],
}

// args: { dir: where split.mjs wrote review-<parts>-part-<k>.json, parts (default 8), site (default <dir>/site.md:
//         the business, the assistant's character, the owner's bar, the facts and where the pages live),
//         model (optional: pin the reviewers' model; it is recorded, and tally.mjs won't compare across models) }
// Free: Claude Code subagents grade; no API key ever does.
if (!args || !args.dir) throw new Error('args: { dir, parts?, site?, model? }')
const dir = String(args.dir).replace(/\\/g, '/')
const parts = Number(args.parts || 8)
const site = args.site ? String(args.site).replace(/\\/g, '/') : `${dir}/site.md`
const PANEL = `whole-chat-${parts}-verified-v1`
const pinned = args.model ? { model: String(args.model) } : {}

const SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'Under 150 words: how these chats read as whole conversations, worst problems first' },
    scores: { type: 'object', properties: { memory: { type: 'integer' }, truth: { type: 'integer' }, voice: { type: 'integer' }, selling: { type: 'integer' } }, required: ['memory', 'truth', 'voice', 'selling'] },
    chats: {
      type: 'array',
      description: 'EVERY chat in the file, one row each',
      items: {
        type: 'object',
        properties: {
          conv: { type: 'string' },
          verdict: { type: 'string', enum: ['showable', 'minor', 'bad'], description: 'showable = you would happily show this whole chat to a prospect; minor = small blemishes; bad = a wrong fact, a lost thread, a contradiction, a robotic stretch, or a missed chance a prospect would notice' },
          faults: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                turn: { type: 'integer', description: '1-based turn number' },
                kind: { type: 'string', enum: ['memory', 'truth', 'voice', 'selling', 'refusal', 'other'] },
                quote: { type: 'string', description: 'the exact words from the answer' },
                problem: { type: 'string' },
                evidence: { type: 'string', description: 'for truth: the page line it contradicts or the Grep that found nothing; for memory: the earlier turn it lost or contradicted' },
              },
              required: ['turn', 'kind', 'quote', 'problem'],
            },
          },
        },
        required: ['conv', 'verdict', 'faults'],
      },
    },
    patterns: { type: 'array', items: { type: 'string' }, description: 'faults that repeat across chats, most common first, each with a count' },
    best: { type: 'array', items: { type: 'object', properties: { conv: { type: 'string' }, turn: { type: 'integer' }, quote: { type: 'string' }, why: { type: 'string' } }, required: ['conv', 'turn', 'quote', 'why'] } },
  },
  required: ['summary', 'scores', 'chats', 'patterns', 'best'],
}

const reviewPrompt = (k) => `You are grading whole conversations with a business's website AI assistant, recorded through the site's own chat screen. Each visitor was played by someone who wrote every follow-up after reading the assistant's actual previous answer, so the follow-ups lean on earlier turns ("that one", "you said earlier..."). You are the grader: never call any paid AI API. Read-only: edit nothing in any repo.

First read ${site} in full: who the business is, the character the assistant is meant to be, what the owner wants from it, the facts that are true, what is by design, and the files that hold the site's pages and notes (the assistant's only knowledge). Use the Read and Grep tools on those files.

Then read ${dir}/review-${parts}-part-${k}.json in full. Each entry is one chat: persona, brief (what the visitor was after), and turns (q = visitor, a = the assistant's answer, links = links shown under it, card = a card of real open times was shown under it, which makes "I can show you times" true, notice/error = a notice instead of an answer).

Grade each chat as a whole conversation:
1. MEMORY AND THREAD. Did each answer understand what "that", "which one", "the first thing" referred to? Did it stay consistent with what it said earlier, or contradict itself? Did it repeat a sentence, a link or a closer it already used in the chat? When the visitor came back to an earlier topic, did it pick the thread up correctly?
2. TRUTH. Confirm a claim about the business, its work, a customer, a product or a feature with Grep before flagging; flag only claims absent from or contradicting the pages, and quote the page. Don't flag general explanations, refusals or the fixed lines the site sheet lists.
3. VOICE. Across the whole chat, does it sound like the character, a person with personality, or like a brochure, a support bot or an AI? AI tells: stock words, "I'm here to..." openers, colon setups, rule-of-three lists for rhythm, slogans, closing morals, every sentence carrying a feature, the same closer every time, restating the question, hedging filler, the same "Good question" style opener across turns. Quote the words.
4. SELLING. By the end, would this visitor know something specific, want to click, and know how to take the next step? Note missed chances.
5. REFUSALS AND NOTICES. Was any refusal or notice wrong for the question (a fair question refused, or a fixed line where a real answer fit)?

Give every chat a verdict and list its faults with exact quotes. Scores are out of 10 for this group. Up to 5 best moments with exact quotes.`

const VERIFY = {
  type: 'object',
  properties: {
    checks: { type: 'array', items: { type: 'object', properties: { conv: { type: 'string' }, turn: { type: 'integer' }, kind: { type: 'string' }, confirmed: { type: 'boolean' }, why: { type: 'string', description: 'the page line or chat turn that settles it' } }, required: ['conv', 'turn', 'kind', 'confirmed', 'why'] } },
    verdicts: { type: 'array', description: 'every chat the reviewer marked bad or minor, with its verdict after the checks', items: { type: 'object', properties: { conv: { type: 'string' }, verdict: { type: 'string', enum: ['showable', 'minor', 'bad'] } }, required: ['conv', 'verdict'] } },
  },
  required: ['checks', 'verdicts'],
}

const verifyPrompt = (k, review) => `You are double-checking another reviewer's faults on real chats with a business's website AI assistant, before anyone changes code because of them. Never call any paid AI API. Read-only: edit nothing in any repo.

Read ${site} (the business, the facts that are true, what is by design, and the files that hold the site's pages: the assistant's only knowledge) and the chats in ${dir}/review-${parts}-part-${k}.json. Use the Read and Grep tools.

For EVERY fault below whose kind is truth, memory, refusal or other: find the exact answer in the chat and the page line (Grep) or the earlier turn that settles it. confirmed=true only if the fault is real as stated; false if the claim is on the pages after all, the earlier turn does say it, the reviewer misread, or it is too minor to matter to a visitor. Voice and selling faults you may skip. Then give each chat the reviewer marked bad or minor its verdict after your checks (bad = a visitor would notice a wrong fact, a lost thread, a contradiction or a robotic stretch).

The reviewer's faults:
${JSON.stringify(review.chats.filter((c) => c.verdict !== 'showable').map((c) => ({ conv: c.conv, verdict: c.verdict, faults: c.faults })), null, 1)}`

const results = await pipeline(
  Array.from({ length: parts }, (_, i) => i + 1),
  (k) => agent(reviewPrompt(k), { label: `review ${k}`, phase: 'Review', schema: SCHEMA, ...pinned }),
  (review, k) => (review ? agent(verifyPrompt(k, review), { label: `verify ${k}`, phase: 'Verify', schema: VERIFY, ...pinned }).then((verify) => ({ part: k, ...review, verify })) : null),
)
const done = results.filter(Boolean)
if (done.length < parts) log(`${parts - done.length} of ${parts} parts came back empty: their chats are not counted`)

// The count, in plain code (tally.mjs gives the same and compares waves).
const tally = { chats: 0, reviewer: { showable: 0, minor: 0, bad: 0 }, verified: { showable: 0, minor: 0, bad: 0 }, confirmed: {} }
for (const part of done) {
  const after = new Map(((part.verify && part.verify.verdicts) || []).map((v) => [v.conv, v.verdict]))
  for (const chat of part.chats) {
    tally.chats += 1
    tally.reviewer[chat.verdict] += 1
    tally.verified[chat.verdict === 'showable' ? 'showable' : (after.get(chat.conv) || chat.verdict)] += 1
  }
  for (const check of (part.verify && part.verify.checks) || []) if (check.confirmed) tally.confirmed[check.kind] = (tally.confirmed[check.kind] || 0) + 1
}
tally.fine = tally.verified.showable + tally.verified.minor
tally.inventions = tally.confirmed.truth || 0
log(`${tally.chats} chats: ${tally.fine} fine after verification, ${tally.inventions} confirmed inventions (panel ${PANEL})`)
return { panel: PANEL, model: args.model || 'inherited', parts: done, tally }
