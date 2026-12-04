// Routes to a fallback model when the primary fails (after its own retries). The response's
// modelId says which one answered, so traces and run records show the real model.

import type { Model } from "./types.ts";

export function withFallback(primary: Model, fallback: Model): Model {
  return {
    id: primary.id,
    async complete(request) {
      try {
        return await primary.complete(request);
      } catch {
        request.signal.throwIfAborted();
        return fallback.complete(request);
      }
    },
  };
}
