import { md, notifyUser } from "@perch/channels";
import { errorMessage } from "@perch/common";
import { getOrder, type Order, ordersWithStatus, placementText, placeOrder, usdcPerLink } from "@perch/services/orders";
import { readTestPool } from "@perch/uniswap";

import { fillHint } from "./guide.ts";
import type { BotDeps } from "./types.ts";

// Orders this process is placing right now, so the watcher's resume pass does not place one twice
// (and send a second "placed" message) while an Approve tap is still working on it.
const placing = new Set<bigint>();

/** Places an approved order and returns the message for the user. */
export async function placeAndDescribe(deps: BotDeps, order: Order): Promise<string> {
  placing.add(order.id);
  try {
    const result = await placeOrder(deps, order);
    const fresh = result.status === "open" ? await getOrder(deps.db, order.id) : null;
    const text = placementText(order, result, fresh?.orderExpiresAt ?? null);
    return result.status === "open" ? md.paragraphs(text, await testPriceHint(deps, order)) : text;
  } finally {
    placing.delete(order.id);
  }
}

/** Resumes orders that were approved but not confirmed open (after a restart or handoff), skipping any being placed now. */
export async function resumeApproved(deps: BotDeps): Promise<void> {
  for (const order of await ordersWithStatus(deps.db, ["approved"])) {
    const id = order.id;
    if (placing.has(id)) continue;
    deps.logger.info("resuming placement after restart", { order: id });
    const text = await placeAndDescribe(deps, order);
    await notifyUser(deps.db, order.userId, { text }).catch((error: unknown) => {
      deps.logger.warn("placement notice failed", { order: id, error: errorMessage(error) });
    });
  }
}

/** For a limit order, when /testprice is on: the move that fills it. Null for LP positions or if the pool can't be read. */
async function testPriceHint(deps: BotDeps, order: Order): Promise<string | null> {
  if (order.strategy !== "range_limit" || deps.operator === null) return null;
  const pool = await readTestPool(deps.client).catch(() => null);
  return pool ? fillHint(order, Number(usdcPerLink(pool.sqrtPriceX96))) : null;
}
