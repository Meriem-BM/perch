// The only things the agent runtime knows about a model. Vendor types never leak past an adapter,
// so swapping providers, retrying, or routing to a fallback never touches the loop.

export type ToolCall = { id: string; name: string; arguments: string };

export type ModelMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string | null; toolCalls?: ToolCall[] }
  | { role: "tool"; toolCallId: string; content: string }
  /** A runtime note mid-conversation (for example a repair instruction). */
  | { role: "system"; content: string };

/** JSON Schema parameters, as advertised to the model. */
export type ToolSpec = { name: string; description: string; parameters: Record<string, unknown> };

export type TokenUsage = {
  inputTokens: number;
  outputTokens: number;
  /** Input tokens served from the provider's prompt cache (billed cheaper). Part of inputTokens. */
  cachedInputTokens?: number;
};

export type ModelRequest = {
  system: string;
  messages: readonly ModelMessage[];
  tools: readonly ToolSpec[];
  signal: AbortSignal;
};

export type ModelResponse = {
  text: string | null;
  toolCalls: ToolCall[];
  /** Null when the provider did not report usage. */
  usage: TokenUsage | null;
  /** The model that actually answered (differs from Model.id behind a fallback). */
  modelId: string;
};

export interface Model {
  readonly id: string;
  complete(request: ModelRequest): Promise<ModelResponse>;
}
