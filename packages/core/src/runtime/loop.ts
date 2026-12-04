// The agent loop: model -> tool calls -> observations -> model, bounded by turns, tool calls, and a
// wall-clock deadline. Tools run one at a time in the order the model asked for them. The loop
// never throws for model or tool failures: it stops with a reason and keeps a trace.

import { errorName, untilAborted } from "@perch/common";

import type { ModelMessage, ModelResponse } from "../model/types.ts";
import { toolRegistry } from "../tools/registry.ts";
import type { ToolResult } from "../tools/types.ts";
import { DEFAULT_LIMITS } from "./limits.ts";
import type { Limits, RunOptions, RunResult, StopReason, TraceEntry } from "./types.ts";
import { addUsage, ZERO_USAGE } from "./usage.ts";

export async function runAgent<Context>(options: RunOptions<Context>): Promise<RunResult> {
  const { model, system, ctx, limits = DEFAULT_LIMITS } = options;
  const tag = options.role ? { role: options.role } : {};
  const registry = toolRegistry(options.tools);
  const messages: ModelMessage[] = [...options.history];
  const trace: TraceEntry[] = [];
  const evidence: string[] = [];
  const started = performance.now();
  let usage = ZERO_USAGE;
  let remainingCalls = limits.toolCalls;

  const finish = (stop: StopReason, reply: string | null = null): RunResult => ({
    stop,
    reply,
    evidence,
    trace,
    messages,
    usage,
    durationMs: Math.round(performance.now() - started),
  });

  const controller = new AbortController();
  const { signal } = controller;
  // Read through a function: the signal flips asynchronously, which flow analysis cannot see.
  const aborted = () => signal.aborted;
  const timer = setTimeout(() => {
    controller.abort(new Error("agent run deadline"));
  }, limits.ms);
  try {
    for (let turn = 0; turn < limits.turns; turn++) {
      const modelStarted = performance.now();
      const elapsed = () => performance.now() - modelStarted;
      let response: ModelResponse;
      try {
        response = await untilAborted(signal, () =>
          model.complete({ system, messages: [...messages], tools: registry.specs, signal }),
        );
      } catch (error) {
        const timedOut = signal.aborted;
        trace.push({
          kind: "model",
          ...tag,
          ms: elapsed(),
          outcome: timedOut ? "timeout" : "error",
          errorType: errorName(error),
        });
        return finish(timedOut ? "timeout" : "model_error");
      }
      usage = addUsage(usage, response.usage);
      const modelInfo = { modelId: response.modelId, ...(response.usage ? { usage: response.usage } : {}) };

      const calls = response.toolCalls;
      if (calls.length === 0) {
        trace.push({ kind: "model", ...tag, ms: elapsed(), outcome: "answer", ...modelInfo });
        const reply = response.text?.trim() ? response.text.trim() : null;
        if (reply) messages.push({ role: "assistant", content: reply });
        return finish("answer", reply);
      }

      // Tool call IDs pair calls with results; an empty or repeated ID makes the transcript ambiguous.
      const ids = new Set(calls.map((call) => call.id));
      if (ids.has("") || ids.size !== calls.length) {
        trace.push({
          kind: "model",
          ...tag,
          ms: elapsed(),
          outcome: "error",
          errorType: "ambiguous_tool_call_ids",
          ...modelInfo,
        });
        return finish("model_error");
      }
      trace.push({
        kind: "model",
        ...tag,
        ms: elapsed(),
        outcome: "tool_calls",
        toolCount: calls.length,
        ...modelInfo,
      });
      messages.push({ role: "assistant", content: response.text, toolCalls: calls });

      for (const call of calls) {
        if (aborted()) return finish("timeout");
        if (remainingCalls === 0) return finish("max_tool_calls");
        remainingCalls--;

        const toolStarted = performance.now();
        let result: ToolResult;
        try {
          result = await registry.dispatch(call, ctx, signal);
          signal.throwIfAborted();
        } catch (error) {
          if (!aborted()) throw error;
          trace.push({ kind: "tool", name: call.name, ms: performance.now() - toolStarted, outcome: "timeout" });
          return finish("timeout");
        }

        trace.push({
          kind: "tool",
          name: result.status === "unknown_tool" ? "(unknown)" : call.name,
          ms: performance.now() - toolStarted,
          outcome: result.status,
          ...(result.status === "unavailable" ? { errorType: result.errorType } : {}),
        });
        messages.push({ role: "tool", toolCallId: call.id, content: result.content });
        if (result.status === "success") {
          evidence.push(result.content);
          if (result.endsRun) return finish("tool_completed");
        }
      }
    }
    return finish("max_turns");
  } finally {
    clearTimeout(timer);
  }
}

/** What runs have used of a turn's budget. */
export type Spent = { toolCalls: number; ms: number };

/** The tool calls and time used by `runs` together. */
export function spentBy(runs: readonly RunResult[]): Spent {
  return {
    toolCalls: runs.reduce((sum, run) => sum + run.trace.filter((entry) => entry.kind === "tool").length, 0),
    ms: runs.reduce((sum, run) => sum + run.durationMs, 0),
  };
}

/** The budget left after `spent`, for an extra run (an escalation or a repair). */
export function remainingLimits(limits: Limits, spent: Spent): Spent {
  return { toolCalls: Math.max(0, limits.toolCalls - spent.toolCalls), ms: Math.max(0, limits.ms - spent.ms) };
}

/**
 * The transcript without a trailing, unfinished tool round: an assistant tool-call message whose
 * calls did not all get results (the run stopped mid-round). Providers reject such a transcript,
 * so an extra run (another model, a repair) starts from the last settled point.
 */
export function settledMessages(messages: readonly ModelMessage[]): ModelMessage[] {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message?.role !== "assistant" || !message.toolCalls?.length) continue;
    const answered = new Set(
      messages.slice(index + 1).flatMap((later) => (later.role === "tool" ? [later.toolCallId] : [])),
    );
    const complete = message.toolCalls.every((call) => answered.has(call.id));
    return complete ? [...messages] : messages.slice(0, index);
  }
  return [...messages];
}
