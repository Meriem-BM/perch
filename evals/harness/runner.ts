// Runs a scenario through the real agent turn (prompt, tools, grounding, repair) against an
// in-memory world, then checks its expectations.

import {
  agentTurn,
  inMemoryConversation,
  inMemoryRunRecorder,
  type Limits,
  type Model,
  type ModelRouter,
  modelRouter,
  type TurnResult,
} from "@perch/agent";
import { errorMessage, silentLogger } from "@perch/common";

import type { Observation, ObservedToolCall, Scenario, ScenarioResult } from "./types.ts";
import { createWorld, EVAL_USER } from "./world.ts";

export async function runScenario(
  model: Model | ModelRouter,
  scenario: Scenario,
  limits?: Limits,
): Promise<ScenarioResult> {
  const world = createWorld(scenario.world);
  scenario.setup?.(world);
  const conversation = inMemoryConversation();
  const recorder = inMemoryRunRecorder();
  const deps = {
    models: "complete" in model ? modelRouter(model) : model,
    services: world.services,
    conversation,
    recorder,
    logger: silentLogger,
    sendCard: () => Promise.resolve(),
    ...(limits ? { limits } : {}),
  };
  try {
    let last: TurnResult | null = null;
    for (const message of scenario.messages) last = await agentTurn(deps, EVAL_USER, message);
    if (!last) throw new Error("scenario has no messages");
    const observation = observe(last, [...world.orders.values()]);
    const failures = scenario.expect.flatMap((expectation) => {
      const miss = expectation.check(observation);
      return miss ? [`${expectation.describe}: ${miss}`] : [];
    });
    return { name: scenario.name, passed: failures.length === 0, failures, observation, error: null };
  } catch (error) {
    return { name: scenario.name, passed: false, failures: [], observation: null, error: errorMessage(error) };
  }
}

function observe(turn: TurnResult, orders: Observation["orders"]): Observation {
  // Pair each tool call the model made with its traced outcome, run by run. A repair run's
  // transcript starts with the first run's, so only its new messages count.
  const toolCalls: ObservedToolCall[] = [];
  let offset = 0;
  for (const run of turn.runs) {
    const requested = run.messages
      .slice(offset)
      .flatMap((message) => (message.role === "assistant" ? (message.toolCalls ?? []) : []));
    const outcomes = run.trace.flatMap((entry) => (entry.kind === "tool" ? [entry.outcome] : []));
    requested.forEach((call, index) => {
      toolCalls.push({ name: call.name, args: parseArgs(call.arguments), status: outcomes[index] ?? "not_run" });
    });
    offset = run.messages.length;
  }
  return {
    reply: turn.reply,
    outcome: turn.outcome,
    card: turn.card,
    toolCalls,
    unbacked: turn.unbacked,
    orders,
    inputTokens: turn.runs.reduce((sum, run) => sum + run.usage.inputTokens, 0),
    outputTokens: turn.runs.reduce((sum, run) => sum + run.usage.outputTokens, 0),
    cachedInputTokens: turn.runs.reduce((sum, run) => sum + (run.usage.cachedInputTokens ?? 0), 0),
    byRole: usageByRole(turn),
    durationMs: turn.runs.reduce((sum, run) => sum + run.durationMs, 0),
  };
}

function usageByRole(turn: TurnResult): Observation["byRole"] {
  const byRole: Observation["byRole"] = {
    fast: { calls: 0, inputTokens: 0, outputTokens: 0 },
    strong: { calls: 0, inputTokens: 0, outputTokens: 0 },
  };
  for (const entry of turn.trace) {
    if (entry.kind !== "model") continue;
    const role = byRole[entry.role ?? "strong"];
    role.calls++;
    role.inputTokens += entry.usage?.inputTokens ?? 0;
    role.outputTokens += entry.usage?.outputTokens ?? 0;
  }
  return byRole;
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
