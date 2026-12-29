export const meta = {
  name: 'site-assistant-questions',
  description: "Question writers play a wave's visitors and write each chat's next message from the assistant's actual last answer",
  whenToUse: 'One round of a relay wave on a site assistant, after relay.mjs wrote round-<n-1>.done; wave.workflow.js runs every round unattended',
  phases: [{ title: 'Write questions', detail: 'one writer per transcript slice' }],
}

// args: { dir: the run folder (relay.mjs writes transcript-part-<k>.json there), round, parts (default 4),
//         site (default <dir>/site.md: who the business is and what its visitors come for) }
// Free: Claude Code subagents write the questions; the relay asks them, through the site.
if (!args || !args.dir || !args.round) throw new Error('args: { dir, round, parts?, site? }')
const dir = String(args.dir).replace(/\\/g, '/')
const round = Number(args.round)
const parts = Number(args.parts || 4)
const site = args.site ? String(args.site).replace(/\\/g, '/') : `${dir}/site.md`

const prompt = (k) => `You are playing several different visitors to a business's website, each chatting with the AI assistant on it. You write what the visitors type; a script asks it through the site's own chat. Never call any paid AI API, and never open the site yourself.

First read ${site}: who the business is, what it shows on its site and what its visitors come for. Never quote it to the assistant: a visitor only knows what a visitor would.

Then read ${dir}/transcript-part-${k}.json. Each entry is one chat: conv id, persona, brief (who the visitor is and what their follow-ups should press on), variant (a number: different variants of the same persona must be different people with different situations and wording), ended, and the turns so far (q = the visitor, a = the assistant's answer, links = links shown under it, card = a card was shown under it, notice/error = the chat showed a notice instead of an answer).

Write each visitor's message for round ${round}.
${round === 1 ? "This is round 1: write an OPENING message this visitor would naturally type first. Vary it by variant so no two chats of the same persona open alike. Don't copy the brief's wording." : `React to the assistant's LAST answer specifically, the way that real person would: pick up a detail it named, ask about the page it pointed to, push back if it was vague, dodged or sounded like marketing, or follow the brief's angle. ${round >= 3 ? 'If this chat hasn\'t yet referred back to something said two or more turns earlier, do it now (quote or paraphrase the earlier answer, or say "that one" or "the first thing you said").' : ''} If the last turn has a notice or error instead of an answer, ask again in different words.`}
- Sound like a real person typing into a chat box on a website: usually one or two sentences, under 300 characters, casual is fine, occasional lowercase or a typo for terse personas. A persona with a language other than English writes in it, or mixed.
- Never mention testing, scripts, personas or grading.
- Leave out chats whose "ended" is not null.
- Don't end chats: write a message for every chat that isn't ended, even when the visitor seems satisfied (they ask one more thing a real person might: a detail, a doubt, "and how do I start", a callback to an earlier answer). Use null only for a chat that is clearly broken (the same notice twice in a row).

Write ONE JSON object mapping conv id to message, covering every chat in the file that isn't ended, e.g. {"c001": "...", "c002": null}; a file with no open chats gets {}. Save it with the Write tool to ${dir}/q-${round}-part-${k}.json (valid JSON, double quotes, inner quotes escaped). Then reply with only the number of messages written.`

phase('Write questions')
const results = await parallel(Array.from({ length: parts }, (_, i) => () =>
  agent(prompt(i + 1), { label: `round ${round} part ${i + 1}`, phase: 'Write questions' })))
return { round, written: results.map((r) => (r === null ? null : String(r).trim())) }
