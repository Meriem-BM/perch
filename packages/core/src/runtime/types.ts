import type { ModelRole } from "../model/router.ts";
import type { Model, ModelMessage, TokenUsage } from "../model/types.ts";
import type { ProcessorTrace } from "../processors.ts";
import type { Tool, ToolStatus } from "../tools/types.ts";

export type Limits = { turns: number; toolCalls: number; ms: number };

export type StopReason = "answer" | "tool_completed" | "max_turns" | "max_tool_calls" | "timeout" | "model_error";

export type ModelTrace = {
  kind: "model";
  /** Which router role made the call. */
  role?: ModelRole;
  ms: number;
  outcome: "answer" | "tool_calls" | "error" | "timeout";
  modelId?: string;
  toolCount?: number;
  usage?: TokenUsage;
  errorType?: string;
};
export type ToolTrace = { kind: "tool"; name: string; ms: number; outcome: ToolStatus | "timeout"; errorType?: string };
export type TraceEntry = ModelTrace | ToolTrace | ProcessorTrace;

export type RunResult = {
  reply: string | null;
  stop: StopReason;
  /** Successful tool results: the only tool output that may ground numbers in the reply. */
  evidence: string[];
  trace: TraceEntry[];
  /** The full transcript after the run, including the final assistant message. */
  messages: ModelMessage[];
  usage: TokenUsage;
  durationMs: number;
};

export type RunOptions<Context> = {
  model: Model;
  system: string;
  history: readonly ModelMessage[];
  tools: readonly Tool<Context>[];
  ctx: Context;
  limits?: Limits;
  /** Tags every model trace entry with the router role that ran it. */
  role?: ModelRole;
};
