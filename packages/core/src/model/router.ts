// The model router: a cost cascade. The fast (cheap) model takes each turn first; the strong model
// takes over only on an objective failure signal (an error, an exhausted budget, no reply, or a
// reply that fails the output checks). Without a fast model, the strong model does everything.

import type { Model } from "./types.ts";

export type ModelRole = "fast" | "strong";

export type ModelRouter = Readonly<Record<ModelRole, Model>>;

export function modelRouter(strong: Model, fast: Model = strong): ModelRouter {
  return { fast, strong };
}

/** True when a separate fast model is configured, so turns start cheap and may escalate. */
export const cascades = (router: ModelRouter) => router.fast !== router.strong;
