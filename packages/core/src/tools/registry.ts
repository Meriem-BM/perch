import type { ToolCall, ToolSpec } from "../model/types.ts";
import { failure } from "./define.ts";
import type { Tool, ToolResult } from "./types.ts";

export type ToolRegistry<Context> = {
  readonly specs: readonly ToolSpec[];
  dispatch(call: ToolCall, context: Context, signal: AbortSignal): Promise<ToolResult>;
};

export function toolRegistry<Context>(tools: readonly Tool<Context>[]): ToolRegistry<Context> {
  const byName = new Map<string, Tool<Context>>();
  for (const tool of tools) {
    if (byName.has(tool.spec.name)) throw new Error(`Tool already registered: ${tool.spec.name}`);
    byName.set(tool.spec.name, tool);
  }
  return {
    specs: tools.map((tool) => tool.spec),
    dispatch(call, context, signal) {
      const tool = byName.get(call.name);
      return tool
        ? tool.invoke(call.arguments, context, signal)
        : Promise.resolve(failure("unknown_tool", `unknown tool ${call.name}`));
    },
  };
}
