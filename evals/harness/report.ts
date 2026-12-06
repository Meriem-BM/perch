import { mkdirSync, writeFileSync } from "node:fs";

import { toJson } from "@perch/common";

import type { ScenarioResult } from "./types.ts";

export type EvalSummary = {
  model: string;
  /** The cheaper model that goes first, or null when the strong model does everything. */
  fastModel: string | null;
  promptVersion: string;
  total: number;
  passed: number;
  results: ScenarioResult[];
};

export function printReport(summary: EvalSummary): void {
  for (const result of summary.results) {
    const o = result.observation;
    const escalated = o && o.byRole.fast.calls > 0 && o.byRole.strong.calls > 0 ? ", escalated" : "";
    const stats = o
      ? ` (${o.outcome}${escalated}, ${o.inputTokens}+${o.outputTokens} tokens, ${o.cachedInputTokens} cached, ${o.durationMs}ms)`
      : "";
    console.log(`${result.passed ? "PASS" : "FAIL"}  ${result.name}${stats}`);
    if (result.error) console.log(`      error: ${result.error}`);
    for (const failure of result.failures) console.log(`      ${failure}`);
  }
  const rate = summary.total ? Math.round((summary.passed / summary.total) * 100) : 0;
  const models = summary.fastModel ? `fast=${summary.fastModel} strong=${summary.model}` : `model=${summary.model}`;
  console.log(`\n${summary.passed}/${summary.total} passed (${rate}%) ${models} prompt=${summary.promptVersion}`);
  const observed = summary.results.flatMap((result) => (result.observation ? [result.observation] : []));
  for (const role of ["fast", "strong"] as const) {
    const calls = observed.reduce((sum, o) => sum + o.byRole[role].calls, 0);
    if (calls === 0) continue;
    const input = observed.reduce((sum, o) => sum + o.byRole[role].inputTokens, 0);
    const output = observed.reduce((sum, o) => sum + o.byRole[role].outputTokens, 0);
    console.log(`${role}: ${calls} calls, ${input} input + ${output} output tokens`);
  }
  const escalations = observed.filter((o) => o.byRole.fast.calls > 0 && o.byRole.strong.calls > 0).length;
  if (summary.fastModel) console.log(`escalated: ${escalations}/${observed.length} scenarios`);
}

/** Writes the full results to .state/evals/<timestamp>.json and returns the path. */
export function writeReport(summary: EvalSummary, directory = ".state/evals"): string {
  mkdirSync(directory, { recursive: true });
  const path = `${directory}/${new Date().toISOString().replaceAll(":", "-")}.json`;
  writeFileSync(path, `${toJson(summary)}\n`);
  return path;
}
