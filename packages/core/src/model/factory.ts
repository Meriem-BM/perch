import type { ModelConfig, ModelEndpoint } from "@perch/config";

import { withFallback } from "./fallback.ts";
import { openAIModel } from "./openai/adapter.ts";
import { DEFAULT_RETRY_POLICY, withRetry } from "./retry.ts";
import { type ModelRouter, modelRouter } from "./router.ts";
import type { Model } from "./types.ts";

/** One model with the production stack: provider adapter, retries, then the fallback model. */
export function createModel(config: ModelConfig, endpoint: ModelEndpoint = config.primary, fetchImpl = fetch): Model {
  const policy = { ...DEFAULT_RETRY_POLICY, maxRetries: config.maxRetries };
  const model = withRetry(openAIModel(endpoint, fetchImpl), policy);
  return config.fallback ? withFallback(model, withRetry(openAIModel(config.fallback, fetchImpl), policy)) : model;
}

/** The strong model (MODEL_ID) and, if MODEL_FAST_ID is set, the fast model that goes first. */
export function createModels(config: ModelConfig, fetchImpl: typeof fetch = fetch): ModelRouter {
  const strong = createModel(config, config.primary, fetchImpl);
  return config.fast ? modelRouter(strong, createModel(config, config.fast, fetchImpl)) : modelRouter(strong);
}
