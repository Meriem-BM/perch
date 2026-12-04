import type { z } from "zod";

import type { ToolSpec } from "../model/types.ts";

/**
 * What the model sees after a tool call. Only `success` content counts as evidence for numbers in a
 * reply; `unavailable` hides the internal error from the model (it is kept in the trace).
 */
export type ToolResult =
  | { status: "success"; content: string; endsRun: boolean }
  | { status: "invalid_arguments" | "unknown_tool" | "refused"; content: string }
  | { status: "unavailable"; content: string; errorType: string };

export type ToolStatus = ToolResult["status"];

export type Tool<Context> = {
  readonly spec: ToolSpec;
  invoke(rawArguments: string, context: Context, signal: AbortSignal): Promise<ToolResult>;
};

export type ToolDefinition<Context, Schema extends z.ZodType> = {
  name: string;
  description: string;
  input: Schema;
  /** End the run after this tool succeeds (for example: a confirmation card was sent). */
  endsRun?: boolean;
  /**
   * The tool body. Bound reads with the signal; check it before starting a write. Throw
   * ToolUserError for refusals the user should hear about.
   */
  run(args: z.output<Schema>, context: Context, signal: AbortSignal): Promise<unknown>;
};
