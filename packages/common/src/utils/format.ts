// Display formatting. Every function rounds toward zero, so a displayed amount is never more than
// the real one.

import { formatUnits } from "viem";

/** Keeps at most `maxDecimals` fractional digits (truncating) and drops trailing zeros. */
export function truncateDecimals(value: string, maxDecimals: number): string {
  const [whole = "0", fraction = ""] = value.split(".");
  const kept = fraction.slice(0, maxDecimals).replace(/0+$/, "");
  return kept ? `${whole}.${kept}` : whole;
}

/** A raw token amount as a short decimal string. */
export function formatAmount(raw: bigint, decimals: number, maxDecimals = 6): string {
  return truncateDecimals(formatUnits(raw, decimals), maxDecimals);
}

/** Basis points as a percentage with two decimals: 5 -> "0.05", 10000 -> "100.00". */
export function formatBps(bps: number): string {
  return `${Math.floor(bps / 100)}.${String(bps % 100).padStart(2, "0")}`;
}

/** Signed basis points as a percentage: -125 -> "-1.25", 40 -> "+0.40". */
export function formatSignedBps(bps: number): string {
  return `${bps < 0 ? "-" : "+"}${formatBps(Math.abs(bps))}`;
}

/** "2026-12-03 17:00" (UTC, minutes). */
/** "Dec 6, 19:40 UTC", for people. */
export function formatUtcTime(date: Date): string {
  const day = date.toLocaleString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
  return `${day}, ${formatUtcMinute(date).slice(11)} UTC`;
}

export function formatUtcMinute(date: Date): string {
  return date.toISOString().replace("T", " ").slice(0, 16);
}
