// A model that replays a fixed script and records what it was sent. For loop, turn, and flow tests.

import type { Model, ModelRequest, ModelResponse, ToolCall } from "@perch/agent";

export type ScriptStep =
  Partial<ModelResponse> | ((request: ModelRequest) => Partial<ModelResponse> | Promise<Partial<ModelResponse>>);

export type ScriptedModel = Model & { seen: ModelRequest[] };

export function scriptedModel(steps: readonly ScriptStep[], id = "scripted"): ScriptedModel {
  const seen: ModelRequest[] = [];
  let index = 0;
  return {
    id,
    seen,
    async complete(request) {
      seen.push(structuredClone({ ...request, signal: undefined }) as unknown as ModelRequest);
      const step = steps[index++];
      if (!step) throw new Error("script exhausted");
      const partial = typeof step === "function" ? await step(request) : step;
      return { text: null, toolCalls: [], usage: null, modelId: id, ...partial };
    },
  };
}

export const toolCall = (name: string, args: unknown, id = `c-${name}`): ToolCall => ({
  id,
  name,
  arguments: JSON.stringify(args),
});

/** A model step that calls one tool. */
export const callTool = (name: string, args: unknown, id?: string): Partial<ModelResponse> => ({
  toolCalls: [toolCall(name, args, id)],
});

/** A model step that answers with text. */
export const answer = (text: string): Partial<ModelResponse> => ({ text });

/** The JSON of the last tool result in a request. */
export function lastToolResult(request: ModelRequest): Record<string, unknown> {
  const message = request.messages.at(-1);
  return message?.role === "tool" ? (JSON.parse(message.content) as Record<string, unknown>) : {};
}

/** A model that must never be called. */
export const unusedModel: Model = {
  id: "unused",
  complete: () => Promise.reject(new Error("no model calls expected")),
};
