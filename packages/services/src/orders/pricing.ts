// Prices are always shown to users as USDC per LINK, whichever token is sold.

import { formatUnits } from "viem";

import { truncateDecimals } from "@perch/common";
import { getSqrtRatioAtTick, humanPriceToRatio, parseDecimal, type Ratio, TEST_POOL } from "@perch/uniswap";

import type { Order, Plan } from "./types.ts";

const { token0: USDC, token1: LINK } = TEST_POOL;
const PRICE_DECIMALS = 4;

/** USDC per LINK at a square-root price, rounded down. Display only. */
export function usdcPerLink(sqrtPriceX96: bigint): string {
  const scaled = (10n ** 18n * (1n << 192n)) / (sqrtPriceX96 * sqrtPriceX96);
  return truncateDecimals(formatUnits(scaled, USDC.decimals), PRICE_DECIMALS);
}

/** A "USDC per LINK" decimal string as an exact pool ratio (token1 per token0, raw units). */
export function usdcPerLinkToRatio(price: string): Ratio {
  // The base token is LINK, which is token1.
  return humanPriceToRatio(parseDecimal(price.replaceAll(",", "")), false, USDC.decimals, LINK.decimals);
}

/** Range edges as USDC per LINK, low to high. */
export function rangePrices(range: Pick<Plan, "tickLower" | "tickUpper">): [low: string, high: string] {
  return [usdcPerLink(getSqrtRatioAtTick(range.tickUpper)), usdcPerLink(getSqrtRatioAtTick(range.tickLower))];
}

/**
 * Average USDC per LINK over the part that converted, from exact integer amounts.
 * Selling LINK: USDC received / LINK sold. Selling USDC: USDC spent / LINK received.
 * Four decimals, rounded down. Null when nothing converted.
 */
export function averagePrice(
  order: Pick<Order, "sellToken" | "amountInRaw">,
  usdcBack: bigint,
  linkBack: bigint,
): string | null {
  const [usdc, link] =
    order.sellToken === "LINK" ? [usdcBack, order.amountInRaw - linkBack] : [order.amountInRaw - usdcBack, linkBack];
  if (usdc <= 0n || link <= 0n) return null;
  const scale = 10n ** BigInt(PRICE_DECIMALS);
  // (usdc / 1e6) / (link / 1e18), times 10^4.
  const scaled = (usdc * 10n ** BigInt(LINK.decimals - USDC.decimals) * scale) / link;
  return truncateDecimals(formatUnits(scaled, PRICE_DECIMALS), PRICE_DECIMALS);
}
