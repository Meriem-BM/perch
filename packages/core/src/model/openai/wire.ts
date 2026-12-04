// OpenAI Chat Completions wire format: request mapping and response validation.

import { z } from "zod";

import type { ModelMessage, ModelRequest, TokenUsage, ToolCall } from "../types.ts";

export function chatCompletionsBody(model: string, request: ModelRequest) {
  return {
    model,
    messages: [{ role: "system", content: request.system }, ...request.messages.map(toWireMessage)],
    tools: request.tools.map((tool) => ({
      type: "function",
      function: { name: tool.name, description: tool.description, parameters: tool.parameters },
    })),
    tool_choice: "auto",
    // One call at a time: a later call can depend on an earlier result (plan, then card).
    parallel_tool_calls: false,
  };
}

function toWireMessage(message: ModelMessage) {
  switch (message.role) {
    case "user":
    case "system":
      return { role: message.role, content: message.content };
    case "assistant":
      return {
        role: "assistant",
        content: message.content,
        ...(message.toolCalls?.length
          ? {
              tool_calls: message.toolCalls.map((call) => ({
                id: call.id,
                type: "function",
                function: { name: call.name, arguments: call.arguments },
              })),
            }
          : {}),
      };
    case "tool":
      return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
  }
}

const ResponseSchema = z.object({
  model: z.string().optional(),
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullable().optional(),
          tool_calls: z
            .array(
              z.object({
                id: z.string(),
                type: z.literal("function"),
                function: z.object({ name: z.string(), arguments: z.string() }),
              }),
            )
            .nullable()
            .optional(),
        }),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number().int(),
      completion_tokens: z.number().int(),
      prompt_tokens_details: z.object({ cached_tokens: z.number().int().optional() }).nullable().optional(),
    })
    .nullable()
    .optional(),
});

export type ParsedResponse = {
  text: string | null;
  toolCalls: ToolCall[];
  usage: TokenUsage | null;
  model: string | null;
};

export function parseChatCompletion(json: unknown): ParsedResponse | null {
  const parsed = ResponseSchema.safeParse(json);
  if (!parsed.success) return null;
  const message = parsed.data.choices[0]?.message;
  const usage = parsed.data.usage;
  return {
    text: message?.content ?? null,
    toolCalls: (message?.tool_calls ?? []).map((call) => ({
      id: call.id,
      name: call.function.name,
      arguments: call.function.arguments,
    })),
    usage: usage ? usageOf(usage) : null,
    model: parsed.data.model ?? null,
  };
}

function usageOf(usage: {
  prompt_tokens: number;
  completion_tokens: number;
  prompt_tokens_details?: { cached_tokens?: number | undefined } | null | undefined;
}): TokenUsage {
  const cached = usage.prompt_tokens_details?.cached_tokens ?? 0;
  return {
    inputTokens: usage.prompt_tokens,
    outputTokens: usage.completion_tokens,
    ...(cached > 0 ? { cachedInputTokens: cached } : {}),
  };
}

/** Retry-After in milliseconds (seconds or an HTTP date), or null. */
export function retryAfterMs(header: string | null, now = Date.now()): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(header);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}
