export const meta = {
  name: 'site-assistant-wave',
  description: "Runs a relay wave's question rounds unattended: wait for each round's answers, then the writers write the next questions",
  whenToUse: 'Beside a running relay.mjs, started right after it, with the same run folder',
  phases: [{ title: 'Rounds', detail: 'wait for the round, then the question writers' }],
}

// args: { dir: the run folder, qa: this kit's scripts/site-assistant-qa folder (for wait-for.mjs and
//         questions.workflow.js), from (first round to write, default 1), to (last, default 6),
//         parts (default 4, as relay.mjs --parts), site (default <dir>/site.md) }
// Free: Claude Code subagents only. The relay, running beside it, is what costs money.
if (!args || !args.dir || !args.qa) throw new Error('args: { dir, qa, from?, to?, parts?, site? }')
const dir = String(args.dir).replace(/\\/g, '/')
const qa = String(args.qa).replace(/\\/g, '/')
const from = Number(args.from || 1)
const to = Number(args.to || 6)
const parts = Number(args.parts || 4)
const site = args.site ? String(args.site).replace(/\\/g, '/') : `${dir}/site.md`

// One command that blocks until the round is in (at most 9 minutes), so no agent loops on its own turns.
const waitFor = (round) => `Run this one command exactly as written, with the Bash tool's timeout set to 600000 ms, then reply with only the last line of its output (ready, finished or waiting). Do nothing else.

node "${qa}/wait-for.mjs" "${dir}" ${round} --minutes 9`

phase('Rounds')
const rounds = []
for (let round = from; round <= to; round += 1) {
  let state = 'waiting'
  // Three waits of nine minutes at most: a round that takes longer has stalled.
  for (let tries = 0; tries < 3 && /waiting/.test(state); tries += 1) {
    const said = await agent(waitFor(round - 1), { label: `wait for round ${round - 1}`, phase: 'Rounds', model: 'haiku', effort: 'low' })
    state = String(said || '').trim().split('\n').pop()
  }
  log(`round ${round - 1}: ${state}`)
  if (!/ready/.test(state)) {
    rounds.push({ round, stopped: state })
    break
  }
  const wrote = await workflow({ scriptPath: `${qa}/workflows/questions.workflow.js` }, { dir, round, parts, site })
  rounds.push({ round, wrote })
}
return rounds
