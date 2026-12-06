// One record per agent turn: what ran, how long, how many tokens, and how it ended. No message text.

import { toJson } from "@perch/common";
import type { StopReason, TokenUsage, TraceEntry } from "@perch/core";
import type { Db } from "@perch/db";

export type TurnOutcome =
  | "reply"
  | "card"
  /** The model priced a trade but didn't ask for its card, so code sent it. */
  | "card_by_code"
  | "repaired"
  | "fallback"
  | "rejected_input"
  /** A follow-up on an event was sent, had nothing to add, or was dropped because it failed a check. */
  | "follow_up"
  | "follow_up_skipped"
  | "follow_up_dropped";

export type AgentRunRecord = {
  userId: bigint;
  modelId: string;
  promptVersion: string;
  stop: StopReason | "not_run";
  outcome: TurnOutcome;
  trace: readonly TraceEntry[];
  usage: TokenUsage;
  durationMs: number;
  unbackedNumbers: readonly string[];
};

export interface RunRecorder {
  record(run: AgentRunRecord): Promise<void>;
}

export const countModelCalls = (trace: readonly TraceEntry[]) => trace.filter((entry) => entry.kind === "model").length;
export const countToolCalls = (trace: readonly TraceEntry[]) => trace.filter((entry) => entry.kind === "tool").length;

export function postgresRunRecorder(db: Db): RunRecorder {
  return {
    async record(run) {
      await db
        .insertInto("agent_runs")
        .values({
          user_id: run.userId,
          model_id: run.modelId,
          prompt_version: run.promptVersion,
          stop_reason: run.stop,
          outcome: run.outcome,
          model_calls: countModelCalls(run.trace),
          tool_calls: countToolCalls(run.trace),
          input_tokens: run.usage.inputTokens,
          output_tokens: run.usage.outputTokens,
          cached_input_tokens: run.usage.cachedInputTokens ?? 0,
          duration_ms: run.durationMs,
          unbacked_numbers: [...run.unbackedNumbers],
          trace: toJson(run.trace), // bigint-safe JSON text
        })
        .execute();
    },
  };
}

export function inMemoryRunRecorder(): RunRecorder & { runs: AgentRunRecord[] } {
  const runs: AgentRunRecord[] = [];
  return {
    runs,
    record(run) {
      runs.push(run);
      return Promise.resolve();
    },
  };
}
