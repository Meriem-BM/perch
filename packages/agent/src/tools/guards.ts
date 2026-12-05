import type { Address } from "viem";

import { untilAborted } from "@perch/common";
import { normalizeNumber, ToolUserError } from "@perch/core";
import { DEFAULT_SLIPPAGE_BPS } from "@perch/services/swaps";

import type { ToolContext } from "../context.ts";

/** Refuses a value the user never wrote: the model may not invent amounts or prices. */
export function requireUserNumber(ctx: ToolContext, value: string, field: string): void {
  if (!ctx.userNumbers.has(normalizeNumber(value))) {
    throw new ToolUserError(
      `The ${field} "${value}" does not appear in the user's messages. Ask the user for the ${field}.`,
    );
  }
}

/** Slippage the user stated, as a percent string ("0.5"), in basis points; `fallback` when unstated. */
export function slippageBps(ctx: ToolContext, percent: string | undefined, fallback = DEFAULT_SLIPPAGE_BPS): number {
  if (percent === undefined) return fallback;
  requireUserNumber(ctx, percent, "slippage");
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(percent.trim());
  if (!match) throw new ToolUserError(`"${percent}" is not a slippage percent I can use, e.g. 0.5 or 1.`);
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

export async function requireWallet(ctx: ToolContext, signal: AbortSignal): Promise<Address> {
  const address = await untilAborted(signal, () => ctx.services.walletOf(ctx.userId));
  if (!address) throw new ToolUserError("The user has no wallet yet. Tell them to send /start.");
  return address;
}

export async function requirePool(ctx: ToolContext, signal: AbortSignal, refusal: string) {
  const pool = await untilAborted(signal, () => ctx.services.pool());
  if (!pool) throw new ToolUserError(refusal);
  return pool;
}
