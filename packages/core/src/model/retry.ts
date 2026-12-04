// Retries transient model failures (rate limits, 5xx, network) with exponential backoff and jitter.
// Waits are cut short by the request's signal, so retries never outlive the run's deadline.

import { sleep } from "@perch/common";

import { ModelError } from "./errors.ts";
import type { Model } from "./types.ts";

export type RetryPolicy = { maxRetries: number; baseDelayMs: number; maxDelayMs: number };

export const DEFAULT_RETRY_POLICY: RetryPolicy = { maxRetries: 2, baseDelayMs: 300, maxDelayMs: 4_000 };

export function backoffDelay(
  attempt: number,
  policy: RetryPolicy,
  retryAfterMs: number | null,
  random = Math.random,
): number {
  if (retryAfterMs !== null) return Math.min(retryAfterMs, policy.maxDelayMs);
  const exponential = policy.baseDelayMs * 2 ** attempt;
  return Math.min(policy.maxDelayMs, Math.round(exponential / 2 + random() * (exponential / 2)));
}

export function withRetry(model: Model, policy: RetryPolicy = DEFAULT_RETRY_POLICY): Model {
  return {
    id: model.id,
    async complete(request) {
      for (let attempt = 0; ; attempt++) {
        try {
          return await model.complete(request);
        } catch (error) {
          request.signal.throwIfAborted();
          if (!(error instanceof ModelError) || !error.retryable || attempt >= policy.maxRetries) throw error;
          await sleep(backoffDelay(attempt, policy, error.retryAfterMs), request.signal);
        }
      }
    },
  };
}
