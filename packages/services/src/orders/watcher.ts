// The watcher: plain code, no model calls. Each tick reads the pool once, then every open order's
// position; it records progress, sends short updates through the outbox, and closes filled orders.

import { notifyUser } from "@perch/channels";
import { type PoolState, readPosition, readTestPool } from "@perch/uniswap";

import { queueFollowUp } from "../follow-ups.ts";
import { holdsLease } from "../workers/index.ts";
import { orderButton } from "./callback-data.ts";
import { closeOrder } from "./closing.ts";
import { FULL_FILL_BPS } from "./constants.ts";
import { appButton } from "./messages.ts";
import { usdcPerLink } from "./pricing.ts";
import { addEvent, markExpiryPrompted, ordersWithStatus, recordFill, recordNotice } from "./repository.ts";
import { strategyFor } from "./strategies.ts";
import type { Fill, Order, OrderDeps, WatchSummary } from "./types.ts";

export async function watchTick(deps: OrderDeps, now: Date = new Date()): Promise<WatchSummary> {
  const summary: WatchSummary = { checked: 0, closed: 0, notified: 0 };
  if (!(await holdsLease(deps.db, deps.worker.name))) return summary; // only the lease holder watches

  // Finish anything interrupted mid-close first (crash, restart, uncertain transaction).
  for (const order of await ordersWithStatus(deps.db, ["closing"])) {
    if ((await closeOrder(deps, order.id, order.closeReason ?? "user")) === "closed") summary.closed++;
  }

  const open = await ordersWithStatus(deps.db, ["open"]);
  if (open.length === 0) return summary;
  const pool = await readTestPool(deps.client);
  if (!pool) throw new Error("test pool unreadable");

  for (const order of open) {
    if (order.tokenId === null) continue;
    summary.checked++;
    const { liquidity } = await readPosition(deps.client, order.tokenId, pool.blockNumber);
    const fill = strategyFor(order).fill(order, pool, liquidity);
    const outcome = await checkOrder(deps, order, pool, fill, now);
    if (outcome.closed) summary.closed++;
    summary.notified += outcome.notified;
  }
  return summary;
}

async function checkOrder(deps: OrderDeps, order: Order, pool: PoolState, fill: Fill, now: Date) {
  const strategy = strategyFor(order);
  if (strategy.isComplete(fill)) {
    await addEvent(deps.db, order.id, "filled", { fillBps: FULL_FILL_BPS, block: pool.blockNumber });
    return { closed: (await closeOrder(deps, order.id, "filled")) === "closed", notified: 0 };
  }

  const price = usdcPerLink(pool.sqrtPriceX96);
  let notified = 0;
  const notice = strategy.notice(order, pool, fill);
  if (notice) {
    await deps.db.transaction().execute(async (tx) => {
      await recordNotice(tx, order.id, notice.state, fill.fillBps);
      await addEvent(tx, order.id, notice.event, { fillBps: fill.fillBps, block: pool.blockNumber });
      const text = notice.text(order, fill.fillBps, price);
      await notifyUser(tx, order.userId, { text, buttons: [appButton("position")] });
      if (notice.explain) await queueFollowUp(tx, order.userId, text);
    });
    notified++;
  } else if (fill.fillBps !== order.lastFillBps) {
    await recordFill(deps.db, order.id, fill.fillBps);
  }

  if (now < order.orderExpiresAt) return { closed: false, notified };
  if (strategy.atExpiry(fill) === "close") {
    await addEvent(deps.db, order.id, "expired", { fillBps: 0, block: pool.blockNumber });
    return { closed: (await closeOrder(deps, order.id, "expired")) === "closed", notified };
  }
  if (!order.expiryPrompted) {
    await promptExpiry(deps, order, fill.fillBps, strategy.expiryText(order, fill, price));
    notified++;
  }
  return { closed: false, notified };
}

/** An order at its time limit that the user decides on: ask once, with Close now / Keep 24h more. */
async function promptExpiry(deps: OrderDeps, order: Order, fillBps: number, text: string): Promise<void> {
  await deps.db.transaction().execute(async (tx) => {
    await markExpiryPrompted(tx, order.id);
    await addEvent(tx, order.id, "expiry_prompt", { fillBps });
    await notifyUser(tx, order.userId, {
      text,
      buttons: [orderButton("close", "Close now", order), orderButton("keep", "Keep 24h more", order)],
    });
    await queueFollowUp(tx, order.userId, text);
  });
}
