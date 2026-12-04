import { type Env, integer, optional, required, url } from "./env.ts";

/**
 * One provider (any OpenAI-compatible endpoint), routed for cost:
 * - primary (MODEL_ID): the strong model. Does everything when no fast model is set;
 * - fast (MODEL_FAST_ID): a cheaper model on the same endpoint that takes each turn first; the
 *   strong model steps in only when the fast one fails an objective check;
 * - fallback (MODEL_FALLBACK_ID): used for either when its model fails after retries.
 * Holds API keys: never log.
 */
export type ModelEndpoint = { baseUrl: string; apiKey: string; model: string };
export type ModelConfig = {
  primary: ModelEndpoint;
  fast: ModelEndpoint | null;
  fallback: ModelEndpoint | null;
  maxRetries: number;
};

export function modelConfig(env: Env = process.env): ModelConfig {
  const primary: ModelEndpoint = {
    baseUrl: url("MODEL_BASE_URL", optional(env, "MODEL_BASE_URL", "https://api.openai.com/v1"), ["https:", "http:"]),
    apiKey: required(env, "MODEL_API_KEY"),
    model: required(env, "MODEL_ID"),
  };
  const fallbackModel = env.MODEL_FALLBACK_ID?.trim();
  const fallback: ModelEndpoint | null = fallbackModel
    ? {
        baseUrl: url("MODEL_FALLBACK_BASE_URL", optional(env, "MODEL_FALLBACK_BASE_URL", primary.baseUrl), [
          "https:",
          "http:",
        ]),
        apiKey: optional(env, "MODEL_FALLBACK_API_KEY", primary.apiKey),
        model: fallbackModel,
      }
    : null;
  const fastModel = env.MODEL_FAST_ID?.trim();
  const fast: ModelEndpoint | null = fastModel && fastModel !== primary.model ? { ...primary, model: fastModel } : null;
  return {
    primary,
    fast,
    fallback,
    maxRetries: integer("MODEL_MAX_RETRIES", optional(env, "MODEL_MAX_RETRIES", "2"), 0, 5),
  };
}
