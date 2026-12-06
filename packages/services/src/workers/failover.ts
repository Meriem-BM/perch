// Automatic failover. A worker started with FAILOVER=true watches the current one and takes over
// when two independent signals agree it is gone: its lease heartbeat has been silent for
// FAILOVER_SILENT_SECONDS, and its /health doesn't answer. Then it takes the lease (only if that
// lease is still the silent one) and runs the same handoff an operator would: ENS rights, its own
// URL in perch.eth's agent-endpoint[a2a], position operators, and the on-chain checks.
// A worker that comes back after losing the lease stays fenced; handing back is an operator's call.

import type { Address } from "viem";

import { errorMessage } from "@perch/common";
import type { Check, EnsTarget } from "@perch/ens";

import { FAILOVER_SILENT_SECONDS } from "./constants.ts";
import { handoff, type HandoffDeps } from "./handoff.ts";
import { leaseStatus, takeSilentLease } from "./lease.ts";
import { getWorker } from "./registry.ts";
import type { Worker } from "./types.ts";

/** What one failover check decided. */
export type FailoverOutcome =
  | { action: "none"; why: "no lease" | "current" | "holder alive" | "holder answering" | "lease changed" }
  | { action: "took_over"; from: string; epoch: bigint; checks: Check[] };

export type FailoverDeps = HandoffDeps & {
  /** True if a worker's base URL answers its /health. */
  isAnswering: (url: string) => Promise<boolean>;
};

export async function failoverTick(
  deps: FailoverDeps,
  ens: EnsTarget,
  adminAddress: Address,
  me: Worker,
  silentSeconds = FAILOVER_SILENT_SECONDS,
): Promise<FailoverOutcome> {
  const lease = await leaseStatus(deps.db);
  if (!lease) return { action: "none", why: "no lease" }; // the first worker is made current by hand
  if (lease.holder === me.name) return { action: "none", why: "current" };
  if (lease.silentSeconds < silentSeconds) return { action: "none", why: "holder alive" };

  const holder = await getWorker(deps.db, lease.holder);
  if (holder && (await deps.isAnswering(holder.url))) {
    // Silent in the database but answering over HTTP: something is wrong, but taking over now
    // would only add a second problem. Log it and keep watching.
    deps.logger.warn("current worker is silent but answers /health; not taking over", {
      holder: lease.holder,
      silent_s: Math.round(lease.silentSeconds),
    });
    return { action: "none", why: "holder answering" };
  }

  const epoch = await takeSilentLease(deps.db, me.name, lease, silentSeconds);
  if (epoch === null) return { action: "none", why: "lease changed" };
  deps.logger.warn("current worker is gone; taking over", {
    from: lease.holder,
    silent_s: Math.round(lease.silentSeconds),
    epoch,
  });
  // The lease is ours now, so a failed step must be retried, not forgotten: report it as a failed check.
  const checks = await handoff(deps, ens, adminAddress, me.name).catch((error: unknown) => [
    { what: "handoff finished", ok: false, detail: errorMessage(error) },
  ]);
  return { action: "took_over", from: lease.holder, epoch, checks };
}
