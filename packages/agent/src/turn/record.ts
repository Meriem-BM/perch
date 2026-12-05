// The end of every turn: one summary log line and one agent_runs row. No message text.

import { errorMessage, type Logger } from "@perch/common";
import type { ModelTrace, RunResult, TokenUsage, TraceEntry } from "@perch/core";

import { PROMPT_VERSION } from "../prompt/system-prompt.ts";
import type { RunRecorder, TurnOutcome } from "../run-recorder.ts";

export type TurnSummary = {
  userId: bigint;
  outcome: TurnOutcome;
  runs: readonly RunResult[];
  unbacked: readonly string[];
  trace: TraceEntry[];
  usage: TokenUsage;
  durationMs: number;
  /** Recorded when no model call reported its model (for example a rejected input). */
  defaultModelId: string;
};

export async function recordTurn(recorder: RunRecorder, logger: Logger, turn: TurnSummary): Promise<void> {
  const { trace, usage } = turn;
  const lastModelCall = trace.findLast(
    (entry): entry is ModelTrace => entry.kind === "model" && entry.modelId !== undefined,
  );
  const modelId = lastModelCall?.modelId ?? turn.defaultModelId;
  const stop = turn.runs.at(-1)?.stop ?? ("not_run" as const);
  logger.info("agent turn", {
    user: turn.userId,
    outcome: turn.outcome,
    stop,
    model: modelId,
    prompt: PROMPT_VERSION,
    models: unique(trace.flatMap((entry) => (entry.kind === "model" && entry.role ? [entry.role] : []))),
    tools: trace.flatMap((entry) => (entry.kind === "tool" ? [`${entry.name}:${entry.outcome}`] : [])).join(","),
    processors: trace
      .flatMap((entry) =>
        entry.kind === "processor" && entry.outcome !== "continue" && entry.outcome !== "pass"
          ? [`${entry.name}:${entry.outcome}`]
          : [],
      )
      .join(","),
    tokens_in: usage.inputTokens,
    tokens_cached: usage.cachedInputTokens ?? 0,
    tokens_out: usage.outputTokens,
    ms: turn.durationMs,
  });
  try {
    await recorder.record({
      userId: turn.userId,
      modelId,
      promptVersion: PROMPT_VERSION,
      stop,
      outcome: turn.outcome,
      trace,
      usage,
      durationMs: turn.durationMs,
      unbackedNumbers: [...turn.unbacked],
    });
  } catch (error) {
    logger.warn("agent run not recorded", { error: errorMessage(error) });
  }
}

const unique = (values: readonly string[]) => [...new Set(values)].join(",");
