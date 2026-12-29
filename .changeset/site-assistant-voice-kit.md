---
"@adminigloo/site-assistant": minor
---

`./test` gains the voice kit: forty generic visitor cases (`VOICE_CASES`), `voiceKitDump` (each case built the way the route builds its request, from the site's system prompt and turn notes, as batch prompts for a Claude Code subagent standing in for the model, plus a manifest), `parseVoiceReplies`, and `gradeVoiceKit` / `gradeVoiceReply` / `voiceKitReport`, which grade the stand-in's answers by code: the site's own check (a code that would take out what the model said fails the case), voice rules (stock openers, sign-off scripts, "if you want", mentioning the pages, markdown, a repeated closer, twelve words said twice, names and numbers it was never given) and each case's keys. Labelled prompt lint, not quality evidence. Nothing in it calls a model.
