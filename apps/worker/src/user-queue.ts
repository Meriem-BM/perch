// Runs each user's work in order (one message or tap at a time per user), users in parallel.

import { errorMessage, type Logger } from "@perch/common";

export type UserQueue = {
  run(userId: bigint, work: () => Promise<void>, onError: () => Promise<void>): void;
  /** Resolves when everything queued so far has finished. */
  drain(): Promise<void>;
};

export function userQueue(logger: Logger): UserQueue {
  const tails = new Map<bigint, Promise<void>>();
  return {
    run(userId, work, onError) {
      const next = (tails.get(userId) ?? Promise.resolve()).then(() =>
        work().catch(async (error: unknown) => {
          logger.error("handler error", { user: userId, error: errorMessage(error) });
          await onError().catch(() => {});
        }),
      );
      tails.set(userId, next);
      void next.finally(() => {
        if (tails.get(userId) === next) tails.delete(userId);
      });
    },
    async drain() {
      await Promise.allSettled(tails.values());
    },
  };
}
