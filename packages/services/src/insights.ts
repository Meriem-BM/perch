// Read-only insight for the agent: what the market did (from the pool's swaps) and how the user's
// past orders and swaps turned out (from Postgres). Pure functions over exact integers; display
// strings round toward zero.

import { formatSignedBps } from "@perch/common";
import type { Db } from "@perch/db";
import { getSqrtRatioAtTick, type PoolState, type PoolSwap, Q192 } from "@perch/uniswap";

import { averagePrice, ordersOf, usdcPerLink } from "./orders/index.ts";
import type { Order } from "./orders/types.ts";
import { swapPrice, swapsOf } from "./swaps/index.ts";
import type { Swap } from "./swaps/types.ts";

/** Sepolia makes a block every 12 seconds. */
export const BLOCKS_PER_HOUR = 300n;
export const DEFAULT_MARKET_HOURS = 24;
/** The public Sepolia RPC keeps event logs for only about two days, so a day is the safe limit. */
export const MAX_MARKET_HOURS = 24;
const BPS = 10_000n;

export type MarketSummary = {
  price: string;
  /** USDC per LINK when the window opened (before its first trade); null when it can't be read. */
  opening: string | null;
  /** Lowest and highest USDC per LINK in the window, the opening and current prices included. */
  low: string;
  high: string;
  swaps: number;
  /**
   * Change over the window, signed percent: from the opening price when known, else from the
   * price after the first trade. Null without trades.
   */
  change: string | null;
  volumeUsdcRaw: bigint;
  volumeLinkRaw: bigint;
};

/**
 * Summarizes the window. USDC per LINK falls as sqrtPrice rises (the pool prices LINK per USDC),
 * so the low price is the highest sqrtPrice.
 */
export function marketSummary(
  pool: Pick<PoolState, "sqrtPriceX96">,
  swaps: readonly PoolSwap[],
  openingSqrt: bigint | null = null,
): MarketSummary {
  const prices = [
    ...(openingSqrt === null ? [] : [openingSqrt]),
    ...swaps.map((swap) => swap.sqrtPriceX96),
    pool.sqrtPriceX96,
  ];
  const highestSqrt = prices.reduce((a, b) => (b > a ? b : a));
  const lowestSqrt = prices.reduce((a, b) => (b < a ? b : a));
  const from = swaps.length === 0 ? undefined : (openingSqrt ?? swaps[0]?.sqrtPriceX96);
  return {
    price: usdcPerLink(pool.sqrtPriceX96),
    opening: openingSqrt === null ? null : usdcPerLink(openingSqrt),
    low: usdcPerLink(highestSqrt),
    high: usdcPerLink(lowestSqrt),
    swaps: swaps.length,
    change: from === undefined ? null : formatSignedBps(priceChangeBps(from, pool.sqrtPriceX96)),
    volumeUsdcRaw: swaps.reduce((sum, swap) => sum + abs(swap.amount0), 0n),
    volumeLinkRaw: swaps.reduce((sum, swap) => sum + abs(swap.amount1), 0n),
  };
}

/**
 * The pool's sqrtPrice when a window opened: read at its first block, else just before its first
 * trade (the node may no longer keep the older block). Null without trades, since the price then
 * never moved, or when neither block can be read.
 */
export async function openingSqrtPrice(
  readAt: (blockNumber: bigint) => Promise<bigint | null>,
  fromBlock: bigint,
  swaps: readonly PoolSwap[],
): Promise<bigint | null> {
  const first = swaps[0];
  if (!first) return null;
  return (await readAt(fromBlock)) ?? (await readAt(first.blockNumber - 1n));
}

export type TargetHistory = {
  /** True if the price touched the target at some point in the window. */
  reached: boolean;
  /** How many times the price moved from one side of the target to the other. */
  crossings: number;
};

/**
 * How the window's prices relate to a target, from the opening price (when known), each trade's
 * resulting price and the price now, oldest first. Between two points the price moved one way, so
 * a change of side between neighbours is one crossing.
 */
export function targetHistory(
  pool: Pick<PoolState, "sqrtPriceX96">,
  swaps: readonly PoolSwap[],
  openingSqrt: bigint | null,
  targetSqrt: bigint,
): TargetHistory {
  const prices = [
    ...(openingSqrt === null ? [] : [openingSqrt]),
    ...swaps.map((swap) => swap.sqrtPriceX96),
    pool.sqrtPriceX96,
  ];
  const sides = prices.map((sqrt) => Math.sign(Number(sqrt - targetSqrt)));
  let crossings = 0;
  let last = 0;
  for (const side of sides) {
    if (side !== 0 && last !== 0 && side !== last) crossings++;
    if (side !== 0) last = side;
  }
  const lowest = prices.reduce((a, b) => (b < a ? b : a));
  const highest = prices.reduce((a, b) => (b > a ? b : a));
  return { reached: lowest <= targetSqrt && targetSqrt <= highest, crossings };
}

/** USDC per LINK is k / sqrtP², so its change from `from` to `to` is from² / to² - 1. Toward zero. */
export function priceChangeBps(fromSqrt: bigint, toSqrt: bigint): number {
  return Number(((fromSqrt * fromSqrt - toSqrt * toSqrt) * BPS) / (toSqrt * toSqrt));
}

export type OrderOutcome = {
  order: Order;
  /** USDC per LINK of what converted (fees excluded); null if nothing did. */
  averagePrice: string | null;
  /** USDC per LINK when the order was planned. */
  planPrice: string;
  /** How much better (positive) or worse than selling at the plan price, signed percent. */
  vsPlan: string | null;
};

/** How a settled order turned out against the price when it was planned. Null while unsettled. */
export function orderOutcome(order: Order): OrderOutcome | null {
  if (order.received0Raw === null || order.received1Raw === null) return null;
  const planSqrt = getSqrtRatioAtTick(order.planTick);
  // An LP position is not a sale: no average price, and its result is the fees (listed apart).
  if (order.strategy === "liquidity") {
    return { order, averagePrice: null, planPrice: usdcPerLink(planSqrt), vsPlan: null };
  }
  const usdcBack = order.received0Raw;
  const linkBack = order.received1Raw;
  const [usdc, link] =
    order.sellToken === "LINK" ? [usdcBack, order.amountInRaw - linkBack] : [order.amountInRaw - usdcBack, linkBack];
  return {
    order,
    averagePrice: averagePrice(order, usdcBack, linkBack),
    planPrice: usdcPerLink(planSqrt),
    vsPlan: usdc > 0n && link > 0n ? formatSignedBps(vsPlanBps(order.sellToken, usdc, link, planSqrt)) : null,
  };
}

/**
 * The average price (usdc / link raw) against the plan price, from the seller's side: selling
 * LINK, higher is better; selling USDC (buying LINK), lower is better. In human units the average
 * is usdc·1e12/link and the plan price 1e12·Q192/s², so their ratio is usdc·s² / (link·Q192).
 */
export function vsPlanBps(sellToken: Order["sellToken"], usdc: bigint, link: bigint, planSqrt: bigint): number {
  const got = usdc * planSqrt * planSqrt;
  const plan = link * Q192;
  return Number(sellToken === "LINK" ? ((got - plan) * BPS) / plan : ((plan - got) * BPS) / got);
}

export type History = {
  orders: OrderOutcome[];
  /** Orders not settled yet (open, closing, or ended without a close). */
  unsettled: Order[];
  swaps: { swap: Swap; averagePrice: string | null }[];
  feesUsdcRaw: bigint;
  feesLinkRaw: bigint;
};

/** The user's recent orders and swaps, newest first, with totals of the fees their orders earned. */
export async function historyOf(db: Db, userId: bigint, limit: number): Promise<History> {
  const [orders, swaps] = await Promise.all([ordersOf(db, userId, limit), swapsOf(db, userId, limit)]);
  return summarizeHistory(orders, swaps);
}

export function summarizeHistory(orders: readonly Order[], swaps: readonly Swap[]): History {
  const settled: OrderOutcome[] = [];
  const unsettled: Order[] = [];
  for (const order of orders) {
    const outcome = orderOutcome(order);
    if (outcome) settled.push(outcome);
    else unsettled.push(order);
  }
  return {
    orders: settled,
    unsettled,
    swaps: swaps.map((swap) => ({
      swap,
      averagePrice: swap.amountOutRaw === null ? null : swapPrice(swap, swap.amountOutRaw),
    })),
    feesUsdcRaw: settled.reduce((sum, { order }) => sum + (order.fees0Raw ?? 0n), 0n),
    feesLinkRaw: settled.reduce((sum, { order }) => sum + (order.fees1Raw ?? 0n), 0n),
  };
}

const abs = (value: bigint) => (value < 0n ? -value : value);
