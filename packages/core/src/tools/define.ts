import { z } from "zod";

import { errorName, toJson } from "@perch/common";

import { ToolUserError } from "./errors.ts";
import type { Tool, ToolDefinition, ToolResult } from "./types.ts";

/** What the model is told when a tool fails for an internal reason. */
export const UNAVAILABLE_CONTENT = toJson({ error: "temporarily unavailable; say so and do not guess" });

/**
 * Defines a tool from one zod schema: the same schema is advertised to the model (as JSON Schema)
 * and enforced on every call, so the two can never drift apart.
 */
export function defineTool<Context, Schema extends z.ZodType>(
  definition: ToolDefinition<Context, Schema>,
): Tool<Context> {
  const { name, description, input, endsRun = false } = definition;
  const { $schema: _dialect, ...parameters } = z.toJSONSchema(input, { io: "input" }) as Record<string, unknown>;

  return {
    spec: { name, description, parameters },
    async invoke(rawArguments, context, signal): Promise<ToolResult> {
      let json: unknown;
      try {
        json = rawArguments.trim() ? JSON.parse(rawArguments) : {};
      } catch {
        return failure("invalid_arguments", "arguments are not valid JSON");
      }
      const parsed = input.safeParse(json);
      if (!parsed.success) {
        const issues = parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`);
        return failure("invalid_arguments", "invalid arguments", issues);
      }
      try {
        signal.throwIfAborted();
        const value = await definition.run(parsed.data, context, signal);
        return { status: "success", content: toJson(value), endsRun };
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof ToolUserError) return failure("refused", error.message);
        return { status: "unavailable", content: UNAVAILABLE_CONTENT, errorType: errorName(error) };
      }
    },
  };
}

export function failure(
  status: "invalid_arguments" | "unknown_tool" | "refused",
  error: string,
  issues?: string[],
): ToolResult {
  return { status, content: toJson(issues ? { error, issues } : { error }) };
}
