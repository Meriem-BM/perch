// OpenAI Chat Completions over fetch. Works with any OpenAI-compatible endpoint (MODEL_BASE_URL),
// which is also how a cheaper model is plugged in as a fallback.

import type { ModelEndpoint } from "@perch/config";

import { errorKindForStatus, ModelError } from "../errors.ts";
import type { Model, ModelRequest, ModelResponse } from "../types.ts";
import { chatCompletionsBody, parseChatCompletion, retryAfterMs } from "./wire.ts";

export function openAIModel(endpoint: ModelEndpoint, fetchImpl: typeof fetch = fetch): Model {
  const url = `${endpoint.baseUrl.replace(/\/$/, "")}/chat/completions`;
  return {
    id: endpoint.model,
    async complete(request: ModelRequest): Promise<ModelResponse> {
      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${endpoint.apiKey}` },
          body: JSON.stringify(chatCompletionsBody(endpoint.model, request)),
          signal: request.signal,
        });
      } catch {
        request.signal.throwIfAborted();
        throw new ModelError("network", "model request failed");
      }
      if (!response.ok) {
        await response.body?.cancel();
        const retryAfter = retryAfterMs(response.headers.get("retry-after"));
        throw new ModelError(errorKindForStatus(response.status), `model HTTP ${response.status}`, {
          status: response.status,
          ...(retryAfter === null ? {} : { retryAfterMs: retryAfter }),
        });
      }
      const json: unknown = await response.json().catch(() => null);
      request.signal.throwIfAborted();
      const parsed = parseChatCompletion(json);
      if (!parsed) throw new ModelError("bad_response", "model response has an unexpected shape");
      return {
        text: parsed.text,
        toolCalls: parsed.toolCalls,
        usage: parsed.usage,
        modelId: parsed.model ?? endpoint.model,
      };
    },
  };
}
