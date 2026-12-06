// The outside price Perch compares the test pool with: Chainlink's LINK/USD feed on Sepolia, read
// on chain. The test pool is thin and moved by demos and outside traders, so it can trade far from
// LINK's price elsewhere; the gap tells the agent whether a trade here is a good or a bad deal.
// Exact integers throughout; USDC is counted as one dollar.

import { formatUnits, type PublicClient } from "viem";

import { formatBps, truncateDecimals } from "@perch/common";
import { ACTIVE_MARKET, aggregatorV3Abi, type Market } from "@perch/contracts";
import { Q192 } from "@perch/uniswap";

const BPS = 10_000n;
/** USDC per LINK from sqrtPriceX96 is 10^(18-6)·Q192 / sqrtP² (LINK is token1, 18 decimals; USDC 6). */
const PRICE_SCALE = 10n ** 12n;

export type ReferencePrice = {
  label: string;
  /** The feed's answer: USD per LINK times 10^decimals. */
  answer: bigint;
  decimals: number;
  updatedAt: Date;
};

/** The latest answer of the market's reference feed, or null when it can't be read or is not positive. */
export async function readReferencePrice(
  client: PublicClient,
  reference: Market["reference"] = ACTIVE_MARKET.reference,
): Promise<ReferencePrice | null> {
  try {
    const [, answer, , updatedAt] = await client.readContract({
      address: reference.feed,
      abi: aggregatorV3Abi,
      functionName: "latestRoundData",
    });
    if (answer <= 0n) return null;
    return {
      label: reference.label,
      answer,
      decimals: reference.decimals,
      updatedAt: new Date(Number(updatedAt) * 1000),
    };
  } catch {
    return null;
  }
}

/** The reference as a decimal string, at most 4 decimals, toward zero: "7.4626". */
export function referenceText(reference: ReferencePrice): string {
  return truncateDecimals(formatUnits(reference.answer, reference.decimals), 4);
}

/**
 * How far a pool price (as sqrtPriceX96) is above (positive) or below the reference, in basis
 * points, toward zero: price / reference - 1, with price = 10^12·Q192 / s² and reference = answer / 10^d.
 */
export function vsReferenceBps(sqrtPriceX96: bigint, reference: ReferencePrice): number {
  const price = PRICE_SCALE * Q192 * 10n ** BigInt(reference.decimals);
  const ref = sqrtPriceX96 * sqrtPriceX96 * reference.answer;
  return Number(((price - ref) * BPS) / ref);
}

/** What `linkRaw` LINK is worth in raw USDC at a pool price (mid price, before price impact): link·Q192 / s². */
export function linkValueAtPool(linkRaw: bigint, sqrtPriceX96: bigint): bigint {
  return (linkRaw * Q192) / (sqrtPriceX96 * sqrtPriceX96);
}

/** What `linkRaw` LINK is worth in raw USDC at the reference: link·answer·10^6 / (10^18·10^d). */
export function linkValueAtReference(linkRaw: bigint, reference: ReferencePrice): bigint {
  return (linkRaw * reference.answer * 10n ** 6n) / (10n ** 18n * 10n ** BigInt(reference.decimals));
}

/** Buying LINK more than this far above the reference gets a warning instead of a plain note. */
export const OVERPAY_WARNING_BPS = 2_000;

/**
 * One sentence on how a trade's price compares with the reference, written by code so its numbers
 * are exact: `side` is what the user does with LINK, `what` names the price (the pool's now, or a target).
 */
export function referenceNote(
  side: "sell" | "buy",
  what: "now" | "target",
  sqrtPriceX96: bigint,
  reference: ReferencePrice,
): string {
  const bps = vsReferenceBps(sqrtPriceX96, reference);
  const gap = `${formatBps(Math.abs(bps))}%`;
  const ref = `${reference.label} (${referenceText(reference)} USD)`;
  const subject = what === "now" ? "LINK trades here" : "Your target is";
  const direction = bps >= 0 ? "above" : "below";
  const verdict =
    side === "sell"
      ? bps >= 0
        ? "That's a good price to sell."
        : "Selling here gets less than elsewhere."
      : bps <= 0
        ? "That's a good price to buy."
        : bps > OVERPAY_WARNING_BPS
          ? "Heads-up: you'd pay far more than LINK is worth elsewhere; a limit order at a lower target may suit you better."
          : "You'd pay a bit more than elsewhere.";
  return `${subject} **${gap} ${direction}** ${ref}. ${verdict}`;
}

/** Whole minutes since the feed last updated. */
export function referenceAgeMinutes(reference: ReferencePrice, now: Date = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - reference.updatedAt.getTime()) / 60_000));
}
