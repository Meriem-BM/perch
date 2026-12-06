// While this worker holds the orders lease: heartbeat, resume interrupted placements, watch open
// orders, run stop-losses, and hand new events to the agent for a follow-up. Otherwise it stands by.

import type { Job } from "@perch/common/jobs";
import { takeFollowUps } from "@perch/services/follow-ups";
import { watchTick } from "@perch/services/orders";
import { stopTick } from "@perch/services/swaps";
import { heartbeat, holdsLease } from "@perch/services/workers";

import { type BotDeps, followUp, resumeApproved } from "./bot/index.ts";
import type { UserQueue } from "./user-queue.ts";

export function watcherJob(deps: BotDeps, queue: UserQueue, intervalMs: number): Job {
  let wasCurrent = false;
  return {
    name: "watcher",
    intervalMs,
    async run() {
      const current = await holdsLease(deps.db, deps.worker.name);
      if (current !== wasCurrent) {
        deps.logger.info(
          current ? "now the current worker (holds the orders lease)" : "not the current worker; standing by",
        );
        wasCurrent = current;
      }
      if (!current) return;
      await heartbeat(deps.db, deps.worker.name);
      await resumeApproved(deps);
      const summary = await watchTick(deps);
      if (summary.closed || summary.notified) deps.logger.info("watcher tick", summary);
      const stops = await stopTick(deps);
      if (stops.triggered || stops.expired) deps.logger.info("stop tick", stops);
      // Claimed here, answered in each user's queue: never in the middle of a message they sent.
      // Best effort: a crash before the reply loses only the follow-up, never the notice.
      for (const [userId, notes] of await takeFollowUps(deps.db)) {
        queue.run(
          userId,
          () => followUp(deps, userId, notes),
          () => Promise.resolve(),
        );
      }
    },
  };
}
