// The stop watcher: plain code, no model calls. Each tick finishes swaps and armings interrupted
// mid-run, reads the pool once, expires old stops, and runs every stop whose trigger was reached.

import { notifyUser } from "@perch/channels";
import { readTestPool } from "@perch/uniswap";

import { notifyAndFollowUp } from "../follow-ups.ts";
import { appButton, usdcPerLink, usdcPerLinkToRatio } from "../orders/index.ts";
import { holdsLease } from "../workers/index.ts";
import { swapButton } from "./callback-data.ts";
import { armStop, executeSwap, type SwapDeps } from "./execution.ts";
import { stopArmedText, stopExpiredText, stopTriggeredText, swapResultText } from "./messages.ts";
import { isTriggered } from "./planner.ts";
import { moveSwap, swapsWithStatus } from "./repository.ts";
import type { StopSummary, Swap, SwapResult } from "./types.ts";

export async function stopTick(deps: SwapDeps, now: Date = new Date()): Promise<StopSummary> {
  const summary: StopSummary = { checked: 0, triggered: 0, expired: 0 };
  if (!(await holdsLease(deps.db, deps.worker.name))) return summary; // only the lease holder runs swaps

  for (const swap of await swapsWithStatus(deps.db, ["executing"])) await run(deps, swap);
  for (const stop of await swapsWithStatus(deps.db, ["approved"])) await arm(deps, stop);

  const armed = await swapsWithStatus(deps.db, ["armed"]);
  if (armed.length === 0) return summary;
  const pool = await readTestPool(deps.client);
  if (!pool) throw new Error("test pool unreadable");
  const price = usdcPerLink(pool.sqrtPriceX96);

  for (const stop of armed) {
    summary.checked++;
    if (stop.triggerPrice === null) continue;
    if (now >= stop.expiresAt) {
      if (await moveSwap(deps.db, stop.id, ["armed"], "expired")) {
        await notifyAndFollowUp(deps.db, stop.userId, { text: stopExpiredText(stop) });
        summary.expired++;
      }
      continue;
    }
    if (!isTriggered(stop.tokenIn, pool, usdcPerLinkToRatio(stop.triggerPrice))) continue;
    // The conditional move is the claim: a revoke that lands first wins, and the swap never runs.
    if (!(await moveSwap(deps.db, stop.id, ["armed"], "executing"))) continue;
    summary.triggered++;
    await notifyUser(deps.db, stop.userId, { text: stopTriggeredText(stop, price) });
    await run(deps, { ...stop, status: "executing" });
  }
  return summary;
}

/** Arms an approved stop and tells the user, with a button to revoke it. */
export async function arm(deps: SwapDeps, stop: Swap): Promise<SwapResult | { status: "armed" }> {
  const result = await armStop(deps, stop);
  if (result.status === "armed") {
    await notifyUser(deps.db, stop.userId, {
      text: stopArmedText(stop),
      buttons: [swapButton("revoke", "Revoke stop-loss", stop), appButton("position")],
    });
  } else if (result.status === "failed") {
    await notifyUser(deps.db, stop.userId, { text: swapResultText(stop, result) });
  }
  return result;
}

async function run(deps: SwapDeps, swap: Swap): Promise<void> {
  const result = await executeSwap(deps, swap);
  if (result.status !== "uncertain") {
    await notifyAndFollowUp(deps.db, swap.userId, {
      text: swapResultText(swap, result),
      buttons: [appButton("wallet", "📊 See history")],
    });
  }
}
