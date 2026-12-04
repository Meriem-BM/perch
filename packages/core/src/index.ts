// The generic agent framework: models and the router, the bounded tool loop, processors, tool
// definitions, and grounding.
// Knows nothing about Perch; the Perch agent lives in ../perch.
export * from "./grounding.ts";
export { errorKindForStatus, ModelError, type ModelErrorKind } from "./model/errors.ts";
export { createModel, createModels } from "./model/factory.ts";
export { withFallback } from "./model/fallback.ts";
export { openAIModel } from "./model/openai/adapter.ts";
export { backoffDelay, DEFAULT_RETRY_POLICY, type RetryPolicy, withRetry } from "./model/retry.ts";
export { cascades, type ModelRole, type ModelRouter, modelRouter } from "./model/router.ts";
export type {
  Model,
  ModelMessage,
  ModelRequest,
  ModelResponse,
  TokenUsage,
  ToolCall,
  ToolSpec,
} from "./model/types.ts";
export * from "./processors.ts";
export { DEFAULT_LIMITS } from "./runtime/limits.ts";
export { remainingLimits, runAgent, settledMessages, type Spent, spentBy } from "./runtime/loop.ts";
export type { Limits, ModelTrace, RunOptions, RunResult, StopReason, ToolTrace, TraceEntry } from "./runtime/types.ts";
export { addUsage, ZERO_USAGE } from "./runtime/usage.ts";
export { defineTool, UNAVAILABLE_CONTENT } from "./tools/define.ts";
export { ToolUserError } from "./tools/errors.ts";
export { type ToolRegistry, toolRegistry } from "./tools/registry.ts";
export type { Tool, ToolDefinition, ToolResult, ToolStatus } from "./tools/types.ts";
