// Read-only data for the mini app: the user's wallet, position, stop-loss and history, and the
// pool's market. Every figure comes from the database or a chain read; nothing here signs.

import type { PublicClient } from "viem";

import { addressUrl, txUrl } from "@perch/chain";
import { formatAmount, formatBps } from "@perch/common";
import type { Db } from "@perch/db";
import {
  BLOCKS_PER_HOUR,
  historyOf,
  marketSummary,
  openingSqrtPrice,
  type OrderOutcome,
} from "@perch/services/insights";
import {
  counterToken,
  currentOrder,
  formatToken,
  isInRange,
  type Order,
  rangePrices,
  type SellToken,
  strategyFor,
  tokenAmount,
  usdcPerLink,
} from "@perch/services/orders";
import { activeStop, priceImpactBps, type Swap } from "@perch/services/swaps";
import { readBalances, walletAddressOf } from "@perch/services/wallets";
import {
  type PoolState,
  quoteExactInput,
  readPoolPriceAt,
  readPoolSwaps,
  readPosition,
  readTestPool,
  TOKENS,
  uncollectedFees,
} from "@perch/uniswap";

import type { HistoryItem, Market, Me, Position, PricePoint, Stop, Trade } from "./contract.ts";

const SECONDS_PER_BLOCK = 12;
const HISTORY_LIMIT = 20;
const RECENT_TRADES = 12;
/** Trade sizes for the depth view: how far one trade of each size would move the price. */
const DEPTH_PROBES: readonly { token: SellToken; raw: bigint }[] = [
  { token: "LINK", raw: 10n ** 17n },
  { token: "LINK", raw: 5n * 10n ** 17n },
  { token: "LINK", raw: 10n ** 18n },
  { token: "USDC", raw: 15n * 10n ** 5n },
  { token: "USDC", raw: 75n * 10n ** 5n },
  { token: "USDC", raw: 15n * 10n ** 6n },
];

export type MiniappDeps = { db: Db; client: PublicClient };

// Market

export async function marketView(deps: MiniappDeps, hours: number): Promise<Market | null> {
  const pool = await readTestPool(deps.client);
  if (!pool) return null;
  const from = pool.blockNumber - BigInt(hours) * BLOCKS_PER_HOUR;
  const [swaps, head, depth] = await Promise.all([
    readPoolSwaps(deps.client, pool.address, from > 0n ? from : 0n, pool.blockNumber),
    deps.client.getBlock({ blockNumber: pool.blockNumber }),
    Promise.all(DEPTH_PROBES.map((probe) => impact(deps, pool, probe))),
  ]);
  // Block times are estimated from the head block: Sepolia makes one block every 12 seconds.
  const now = Number(head.timestamp);
  const timeOf = (block: bigint) => now - Number(pool.blockNumber - block) * SECONDS_PER_BLOCK;
  const start = from > 0n ? from : 0n;
  const opening = await openingSqrtPrice((block) => readPoolPriceAt(deps.client, pool.address, block), start, swaps);
  const summary = marketSummary(pool, swaps, opening);
  // The line starts where the window opened, so the first trade's move shows; without trades the
  // price never moved, so it is flat at the current price.
  const points: PricePoint[] = [{ time: timeOf(start), price: Number(summary.opening ?? summary.price) }];
  if (swaps.length > 0 && summary.opening === null) points.pop(); // unknown start: begin at the first trade
  points.push(
    ...swaps.map((swap) => ({ time: timeOf(swap.blockNumber), price: Number(usdcPerLink(swap.sqrtPriceX96)) })),
    { time: now, price: Number(summary.price) },
  );
  const recent: Trade[] = swaps
    .slice(-RECENT_TRADES)
    .reverse()
    .map((swap) => ({
      time: timeOf(swap.blockNumber),
      side: swap.amount1 > 0n ? "sell" : "buy", // LINK into the pool: someone sold LINK
      link: formatToken("LINK", abs(swap.amount1), 4),
      usdc: formatToken("USDC", abs(swap.amount0), 4),
      price: usdcPerLink(swap.sqrtPriceX96),
    }));
  return {
    hours,
    block: pool.blockNumber.toString(),
    price: summary.price,
    low: summary.low,
    high: summary.high,
    trades: summary.swaps,
    change: summary.change,
    volumeUsdc: formatToken("USDC", summary.volumeUsdcRaw, 2),
    volumeLink: formatToken("LINK", summary.volumeLinkRaw, 4),
    depth,
    points: increasing(points),
    recent,
  };
}

async function impact(deps: MiniappDeps, pool: PoolState, probe: (typeof DEPTH_PROBES)[number]) {
  const label = `Sell ${tokenAmount(probe.token, probe.raw)}`;
  try {
    const quote = await quoteExactInput(deps.client, TOKENS[probe.token], probe.raw, pool.blockNumber);
    return { label, impact: formatBps(priceImpactBps(probe.token, probe.raw, quote.amountOut, pool)) };
  } catch {
    return { label, impact: null }; // the pool can't fill it
  }
}

/** Chart times must strictly increase: of several points in one second, the last one wins. */
function increasing(points: PricePoint[]): PricePoint[] {
  const out: PricePoint[] = [];
  for (const point of points) {
    if (out.length > 0 && (out.at(-1)?.time ?? 0) >= point.time) out.pop();
    out.push(point);
  }
  return out;
}

// The user

export async function meView(deps: MiniappDeps, userId: bigint): Promise<Me> {
  const [address, order, stop, history] = await Promise.all([
    walletAddressOf(deps.db, userId),
    currentOrder(deps.db, userId),
    activeStop(deps.db, userId),
    historyOf(deps.db, userId, HISTORY_LIMIT),
  ]);
  const balances = address ? await readBalances(deps.client, address) : null;
  return {
    wallet:
      address && balances
        ? {
            address,
            link: formatAmount(balances.link, TOKENS.LINK.decimals),
            usdc: formatAmount(balances.usdc, TOKENS.USDC.decimals),
            eth: formatAmount(balances.eth, 18),
            explorerUrl: addressUrl(address),
          }
        : null,
    position: order && isLive(order) ? await positionView(deps, order) : null,
    stop: stop ? stopView(stop) : null,
    history: [
      ...history.orders.map(settledItem),
      ...history.unsettled.filter((order) => !isLive(order)).map(unsettledItem),
      ...history.swaps
        .filter(({ swap }) => isPastProposal(swap))
        .map(({ swap, averagePrice }) => swapItem(swap, averagePrice)),
    ].sort((a, b) => (b.when ?? "").localeCompare(a.when ?? "")),
    feesEarned: {
      usdc: formatToken("USDC", history.feesUsdcRaw),
      link: formatToken("LINK", history.feesLinkRaw),
    },
  };
}

const isLive = (order: Order) => order.status === "approved" || order.status === "open" || order.status === "closing";
const isPastProposal = (swap: Swap) => swap.status !== "proposed" && swap.status !== "cancelled";
const abs = (value: bigint) => (value < 0n ? -value : value);

function orderTitle(order: Order): string {
  const [low, high] = rangePrices(order);
  if (order.strategy === "liquidity") return `Liquidity from ${low} to ${high} USDC`;
  const target = order.targetPrice ?? "?";
  return order.sellToken === "LINK"
    ? `Sell ${tokenAmount("LINK", order.amountInRaw)} at ${target} USDC`
    : `Buy LINK with ${tokenAmount("USDC", order.amountInRaw)} at ${target} USDC`;
}

async function positionView(deps: MiniappDeps, order: Order): Promise<Position> {
  const [low, high] = rangePrices(order);
  const base: Position = {
    kind: order.strategy === "liquidity" ? "liquidity" : "limit",
    id: order.id.toString(),
    status: order.status,
    title: orderTitle(order),
    sellToken: order.sellToken,
    low,
    high,
    target: order.targetPrice,
    inRange: null,
    filledPercent: null,
    holds: null,
    fees: null,
    expiresAt: order.status === "approved" ? null : order.orderExpiresAt.toISOString(),
  };
  const tokenId = order.tokenId;
  if (order.status !== "open" || tokenId === null) return base;
  const pool = await readTestPool(deps.client);
  if (!pool) return base;
  const [{ liquidity }, fees] = await Promise.all([
    readPosition(deps.client, tokenId, pool.blockNumber),
    uncollectedFees(deps.client, tokenId),
  ]);
  const fill = strategyFor(order).fill(order, pool, liquidity);
  return {
    ...base,
    inRange: order.strategy === "liquidity" ? isInRange(order, pool) : null,
    filledPercent: order.strategy === "liquidity" ? null : formatBps(fill.fillBps),
    holds: `${tokenAmount(order.sellToken, fill.sellLeft)} + ${tokenAmount(counterToken(order.sellToken), fill.bought)}`,
    fees: `${formatToken("USDC", fees.amount0)} USDC + ${formatToken("LINK", fees.amount1)} LINK`,
  };
}

function stopView(stop: Swap): Stop {
  return {
    id: stop.id.toString(),
    status: stop.status,
    sell: tokenAmount(stop.tokenIn, stop.amountInRaw),
    trigger: stop.triggerPrice ?? "?",
    atLeast: tokenAmount(stop.tokenOut, stop.minOutRaw),
    expiresAt: stop.expiresAt.toISOString(),
  };
}

function settledItem({ order, averagePrice, vsPlan }: OrderOutcome): HistoryItem {
  const back = [
    order.received0Raw ? tokenAmount("USDC", order.received0Raw) : null,
    order.received1Raw ? tokenAmount("LINK", order.received1Raw) : null,
  ].filter((part) => part !== null);
  const fees = `fees ${formatToken("USDC", order.fees0Raw ?? 0n)} USDC + ${formatToken("LINK", order.fees1Raw ?? 0n)} LINK`;
  return {
    kind: order.strategy === "liquidity" ? "liquidity" : "limit",
    id: order.id.toString(),
    title: orderTitle(order),
    result: [`Got ${back.join(" + ") || "nothing"}`, averagePrice && `avg ${averagePrice}`, fees]
      .filter(Boolean)
      .join(" · "),
    vsPlan,
    when: order.closedAt?.toISOString() ?? null,
    txUrl: null,
  };
}

function unsettledItem(order: Order): HistoryItem {
  return {
    kind: order.strategy === "liquidity" ? "liquidity" : "limit",
    id: order.id.toString(),
    title: orderTitle(order),
    result: order.status === "failed" ? "Failed, needs a look" : order.status,
    vsPlan: null,
    when: order.closedAt?.toISOString() ?? null,
    txUrl: null,
  };
}

function swapItem(swap: Swap, averagePrice: string | null): HistoryItem {
  const sell = tokenAmount(swap.tokenIn, swap.amountInRaw);
  const title = swap.kind === "stop" ? `Stop-loss: sell ${sell} at ${swap.triggerPrice ?? "?"}` : `Swap ${sell}`;
  const got = swap.amountOutRaw === null ? null : tokenAmount(swap.tokenOut, swap.amountOutRaw);
  const result =
    swap.status === "done" && got
      ? [`Got ${got}`, averagePrice && `avg ${averagePrice}`].filter(Boolean).join(" · ")
      : swap.status === "failed"
        ? "Did not run, nothing sold"
        : swap.status;
  return {
    kind: swap.kind === "stop" ? "stop" : "swap",
    id: swap.id.toString(),
    title,
    result,
    vsPlan: null,
    when: swap.executedAt?.toISOString() ?? null,
    txUrl: swap.txHash ? txUrl(swap.txHash) : null,
  };
}
