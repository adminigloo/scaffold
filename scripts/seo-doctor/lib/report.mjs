// @ts-check
//
// THE CHECKLIST AS TEXT, grouped by the playbook's phases. Each FAIL carries
// its exact next step and the playbook anchor; each MANUAL names who does it.

import { anchorFor, PHASES, phaseOf } from "./steps.mjs";

/** @typedef {import("./doctor.mjs").DoctorReport} DoctorReport */

const WHO = { owner: "[Owner only] ", "business-owner": "[Business owner only] " };

/**
 * @param {DoctorReport} report
 * @param {{ playbookPath: string }} options
 * @returns {string}
 */
export function formatText(report, { playbookPath }) {
  const lines = ["Doctor: SEO, AEO and ready to market"];
  if (report.url) {
    const final = report.finalUrl && report.finalUrl !== report.url ? `${report.finalUrl}  (asked for ${report.url})` : (report.finalUrl ?? report.url);
    lines.push(`  Site      ${final}`);
  } else {
    lines.push("  Site      not given (run with --url to check the live site)");
  }
  lines.push(`  Project   ${report.project ?? "not given (run with --project to check the code)"}`);
  if (report.projectMode) lines.push(`  Mode      ${report.projectMode.detail}`);
  if (report.url) lines.push(`  Preview   ${report.preview ?? "not given (step 3.8 is listed as MANUAL)"}`);
  lines.push(`  Playbook  ${playbookPath}  (step 3.1 is #step-3-1 there)`);
  lines.push(`  Checked   ${report.checkedAt}, ${report.requests} requests, GET only${report.speedRequests ? `, plus ${report.speedRequests} PageSpeed Insights` : ""}${report.labRuns ? ` and ${report.labRuns} lab run${report.labRuns === 1 ? "" : "s"} in local Chrome` : ""}`);

  for (const [phase, title] of PHASES) {
    const inPhase = report.results.filter((result) => phaseOf(result.step) === phase);
    if (inPhase.length === 0) continue;
    lines.push("", `${phase}. ${title}`);
    for (const result of inPhase) {
      const who = result.who ? WHO[result.who] : "";
      lines.push(`  ${result.status.padEnd(6)}  ${result.step.padEnd(4)}  ${who}${result.title}`);
      const indent = " ".repeat(16);
      if (result.detail) lines.push(`${indent}${result.detail}`);
      if (result.status === "FAIL" && result.next) lines.push(`${indent}Next: ${result.next}`);
      if (result.status === "FAIL" || result.status === "MANUAL") lines.push(`${indent}Playbook: #${anchorFor(result.step)}`);
    }
  }

  const { PASS, FAIL, MANUAL, SKIP } = report.counts;
  lines.push("", `${PASS} PASS, ${FAIL} FAIL, ${MANUAL} MANUAL, ${SKIP} SKIP.`);
  lines.push(
    FAIL === 0
      ? "No FAIL lines."
      : FAIL === 1
        ? "Fix the FAIL line, then run the doctor again."
        : `Fix the ${FAIL} FAIL lines in order, lowest step first, then run the doctor again.`,
  );
  lines.push("A MANUAL line is done only when its playbook Verify line is met and written down, with a date.");
  return `${lines.join("\n")}\n`;
}
