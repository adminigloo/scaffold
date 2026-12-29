#!/usr/bin/env node
// Writes <wave>/plan.json for relay.mjs: who each visitor is and what they're
// after, cycling through a personas file. Free: writes one file.
//
// Usage: node plan.mjs --wave <dir> --personas <file.json> [--chats 20] [--variant-offset 0]
//
// A personas file is a list of {id, persona, brief, locale?}: the brief is for
// the subagent who plays the visitor (who they are, what they want, what their
// follow-ups press on). examples/personas.example.json is a made-up business's.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CEILINGS } from "./lib/guard.mjs";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : fallback;
};
const wave = flag("--wave", null);
const personasFile = flag("--personas", null);
const chats = Number(flag("--chats", "20"));
const offset = Number(flag("--variant-offset", "0"));
if (!wave || !personasFile || !Number.isInteger(chats) || chats < 1 || !Number.isInteger(offset)) {
  console.error("Usage: node plan.mjs --wave <dir> --personas <file.json> [--chats 20] [--variant-offset 0]");
  process.exit(1);
}
if (chats > CEILINGS.chatsPerPlan) {
  console.error(`At most ${CEILINGS.chatsPerPlan} chats in a plan: two runs of ${CEILINGS.chatsPerRun} (relay.mjs --half 1, then --half 2).`);
  process.exit(1);
}
const personas = JSON.parse(readFileSync(path.resolve(personasFile), "utf8"));
const wrong = Array.isArray(personas) && personas.length ? personas.filter((p) => !p || typeof p.id !== "string" || typeof p.persona !== "string" || typeof p.brief !== "string") : null;
if (!wrong || wrong.length) {
  console.error("A personas file is a non-empty list of {id, persona, brief, locale?}.");
  process.exit(1);
}

const plan = Array.from({ length: chats }, (_, i) => {
  const p = personas[i % personas.length];
  return {
    conv: `c${String(i + 1).padStart(3, "0")}`,
    persona_id: p.id,
    persona: p.persona,
    brief: p.brief,
    // Different variants of one persona must be different people: the question writers read it.
    variant: Math.floor(i / personas.length) + offset,
    ...(p.locale ? { locale: p.locale } : {}),
  };
});
mkdirSync(path.resolve(wave), { recursive: true });
writeFileSync(path.join(path.resolve(wave), "plan.json"), JSON.stringify(plan, null, 1));
console.log(`${plan.length} chats from ${personas.length} personas -> ${path.join(path.resolve(wave), "plan.json")}`);
