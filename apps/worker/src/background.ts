// While this worker holds the orders lease: heartbeat, resume interrupted placements, watch open
// orders, run stop-losses, fire price alerts, and hand new events to the agent for a follow-up.
// Otherwise it stands by.

import type { Job } from "@perch/common/jobs";
import type { EnsConfig } from "@perch/config";
import type { Check } from "@perch/ens";
import { alertTick } from "@perch/services/alerts";
import { takeFollowUps } from "@perch/services/follow-ups";
import { watchTick } from "@perch/services/orders";
import { stopTick } from "@perch/services/swaps";
import { type FailoverDeps, failoverTick, handoff, heartbeat, holdsLease } from "@perch/services/workers";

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
      const alerts = await alertTick(deps.db, deps.client);
      if (alerts) deps.logger.info("alerts fired", { count: alerts });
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

/** How long a /health probe may take before the worker counts as not answering. */
const HEALTH_TIMEOUT_MS = 5000;

/**
 * With FAILOVER=true: take over when the current worker is gone (see failoverTick). After a
 * takeover with a failed step, the handoff is re-run until every check passes: each write is
 * recorded per lease epoch, so a re-run finishes it without signing anything twice. Only a
 * handoff this process started is resumed; after a restart, finish it with `pnpm handoff <name> --send`.
 */
export function failoverJob(deps: BotDeps, ens: EnsConfig, intervalMs: number): Job {
  const failover: FailoverDeps = { ...deps, isAnswering };
  const target = { name: ens.name, resolver: ens.resolver };
  let unfinished = false;
  return {
    name: "failover",
    intervalMs,
    async run() {
      if (unfinished) {
        if (!(await holdsLease(deps.db, deps.worker.name))) {
          unfinished = false; // an operator moved the lease on
          return;
        }
        unfinished = !reported(deps, await handoff(failover, target, ens.admin, deps.worker.name));
        return;
      }
      const outcome = await failoverTick(failover, target, ens.admin, deps.worker);
      if (outcome.action !== "took_over") return;
      unfinished = !reported(deps, outcome.checks);
    },
  };
}

async function isAnswering(url: string): Promise<boolean> {
  try {
    const response = await fetch(`${url}/health`, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) });
    return response.ok;
  } catch {
    return false;
  }
}

/** Logs the outcome of a takeover; true if every check passed. */
function reported(deps: BotDeps, checks: readonly Check[]): boolean {
  const failed = checks.filter((check) => !check.ok);
  if (failed.length) {
    deps.logger.error("takeover unfinished; retrying", { failed: failed.map((check) => check.what).join("; ") });
    return false;
  }
  deps.logger.info("took over: perch.eth now names this worker", { checks: checks.length });
  return true;
}
