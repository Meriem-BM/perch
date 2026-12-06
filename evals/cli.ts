// Runs the eval scenarios against the configured model (MODEL_ID, MODEL_API_KEY) and reports.
//   pnpm eval                          every scenario once
//   pnpm eval --only price --repeat 3  scenarios whose name contains "price", three times each
//   pnpm eval --min-pass 0.9           exit 1 below a 90% pass rate (default 1.0)

import { createModels, PROMPT_VERSION } from "@perch/agent";
import { ConfigError } from "@perch/common";
import { modelConfig } from "@perch/config";

import { option } from "../scripts/lib/cli.ts";
import { printReport, writeReport } from "./harness/report.ts";
import { runScenario } from "./harness/runner.ts";
import type { ScenarioResult } from "./harness/types.ts";
import { scenarios } from "./scenarios/all.ts";

let config;
try {
  config = modelConfig();
} catch (error) {
  if (error instanceof ConfigError) {
    console.error(`evals need a model: ${error.message} (see .env.example)`);
    process.exit(2);
  }
  throw error;
}
const models = createModels(config);
const only = option("only")?.toLowerCase();
const repeat = Math.max(1, Number(option("repeat") ?? "1"));
const minPass = Number(option("min-pass") ?? "1");
const selected = scenarios.filter((scenario) => !only || scenario.name.toLowerCase().includes(only));

const results: ScenarioResult[] = [];
for (const scenario of selected) {
  for (let run = 1; run <= repeat; run++) {
    const result = await runScenario(models, scenario);
    results.push(repeat > 1 ? { ...result, name: `${result.name} #${run}` } : result);
  }
}
const summary = {
  model: models.strong.id,
  fastModel: models.fast === models.strong ? null : models.fast.id,
  promptVersion: PROMPT_VERSION,
  total: results.length,
  passed: results.filter((r) => r.passed).length,
  results,
};
printReport(summary);
console.log(`report: ${writeReport(summary)}`);
process.exitCode = summary.total && summary.passed / summary.total >= minPass ? 0 : 1;
