import { z } from "zod";

import { formatBps, formatSignedBps, untilAborted } from "@perch/common";
import { defineTool } from "@perch/core";
import {
  BLOCKS_PER_HOUR,
  DEFAULT_MARKET_HOURS,
  marketSummary,
  MAX_MARKET_HOURS,
  openingSqrtPrice,
} from "@perch/services/insights";
import { formatToken, type SellToken } from "@perch/services/orders";
import {
  referenceAgeMinutes,
  type ReferencePrice,
  referenceText,
  vsReferenceBps,
} from "@perch/services/reference-price";
import { priceImpactBps } from "@perch/services/swaps";
import type { PoolState } from "@perch/uniswap";

import type { ToolContext } from "../context.ts";
import { requirePool } from "./guards.ts";

/** Sizes for the depth check: how far one trade of this size would move the price. */
const DEPTH_PROBES: readonly { token: SellToken; raw: bigint; label: string }[] = [
  { token: "LINK", raw: 10n ** 18n, label: "sell_1_link" },
  { token: "USDC", raw: 15n * 10n ** 6n, label: "sell_15_usdc" },
];

export const getMarketTool = defineTool({
  name: "get_market",
  description:
    "What the test pool's market did over the last hours (at most a day: the testnet node keeps no older trades): " +
    "the price when the window opened and now, low and high, change, " +
    "trade count and volume, depth (price impact of selling 1 LINK or 15 USDC now, from Uniswap's quoter), " +
    "and LINK's price outside the pool (Chainlink LINK/USD) with how far the pool is above or below it. " +
    "Use it for questions about trend, volatility, liquidity or whether the price is good, and before advising on a trade.",
  input: z
    .object({
      hours: z
        .number()
        .int()
        .min(1)
        .max(MAX_MARKET_HOURS)
        .optional()
        .describe(`Window in hours, default ${DEFAULT_MARKET_HOURS}.`),
    })
    .strict(),
  async run(args, ctx: ToolContext, signal) {
    const hours = args.hours ?? DEFAULT_MARKET_HOURS;
    const { pool, swaps, opening } = await readWindow(ctx, signal, hours);
    const summary = marketSummary(pool, swaps, opening);
    const depth = Object.fromEntries(
      await Promise.all(DEPTH_PROBES.map(async (probe) => [probe.label, await impact(ctx, pool, probe)] as const)),
    );
    return {
      window_hours: hours,
      block: pool.blockNumber,
      price_usdc_per_link: summary.price,
      price_when_window_opened: summary.opening,
      low: summary.low,
      high: summary.high,
      trades: summary.swaps,
      change_percent: summary.change,
      change_measured_from: summary.swaps === 0 ? null : summary.opening ? "window_opened" : "after_first_trade",
      volume_usdc: formatToken("USDC", summary.volumeUsdcRaw),
      volume_link: formatToken("LINK", summary.volumeLinkRaw),
      price_impact_percent: depth,
      reference: referenceFacts(await readReference(ctx, signal), pool.sqrtPriceX96, "pool_vs_reference_percent"),
      note: REFERENCE_NOTE,
    };
  },
});

export const REFERENCE_NOTE =
  "Test pool on Sepolia: thin, and moved by Perch's /testprice and by outside traders. " +
  "The reference is LINK's price elsewhere: selling LINK above it is a good deal, buying above it is overpaying.";

/** The pool now, its trades over the last `hours` and its price when that window opened. */
export async function readWindow(ctx: ToolContext, signal: AbortSignal, hours: number) {
  const pool = await requirePool(ctx, signal, "The test pool has not been created yet.");
  const from = pool.blockNumber - BigInt(hours) * BLOCKS_PER_HOUR;
  const start = from > 0n ? from : 0n;
  const swaps = await untilAborted(signal, () => ctx.services.poolSwaps(pool.address, start, pool.blockNumber));
  const opening = await untilAborted(signal, () =>
    openingSqrtPrice((block) => ctx.services.poolPriceAt(pool.address, block), start, swaps),
  );
  return { pool, swaps, opening };
}

/** LINK's price outside the pool, or null when the feed can't be read. */
export function readReference(ctx: ToolContext, signal: AbortSignal): Promise<ReferencePrice | null> {
  return untilAborted(signal, () => ctx.services.referencePrice());
}

/** Chainlink's price and how a given price compares with it, or "unavailable". */
export function referenceFacts(reference: ReferencePrice | null, sqrtPriceX96: bigint, key: string) {
  if (!reference) return "unavailable";
  return {
    source: reference.label,
    usd_per_link: referenceText(reference),
    updated_minutes_ago: referenceAgeMinutes(reference),
    [key]: formatSignedBps(vsReferenceBps(sqrtPriceX96, reference)),
  };
}

/** Price impact of selling the probe now, as a percent, or a short reason when the pool can't fill it. */
async function impact(ctx: ToolContext, pool: PoolState, probe: (typeof DEPTH_PROBES)[number]): Promise<string> {
  try {
    const quote = await ctx.services.quote(probe.token, probe.raw, pool.blockNumber);
    return formatBps(priceImpactBps(probe.token, probe.raw, quote.amountOut, pool));
  } catch {
    return "not enough liquidity";
  }
}
