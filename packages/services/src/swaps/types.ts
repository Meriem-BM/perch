import type { SellToken } from "../orders/index.ts";

export type SwapKind = "market" | "stop";
export type SwapStatus =
  "proposed" | "cancelled" | "approved" | "armed" | "executing" | "done" | "failed" | "expired" | "revoked";

/** A swap plan. Every number is computed by code from chain reads, never by the model. */
export type SwapPlan = {
  kind: SwapKind;
  tokenIn: SellToken;
  tokenOut: SellToken;
  amountInRaw: bigint;
  /** Market: the quoter's answer. Stop: what the amount is worth at the trigger price. */
  quotedOutRaw: bigint;
  /** The swap reverts if it would return less. */
  minOutRaw: bigint;
  slippageBps: number;
  /** Stop only: USDC per LINK, the user's words. */
  triggerPrice: string | null;
  /** Market only: how far the quote is below the pool's spot price (fee included), in bps. */
  priceImpactBps: number | null;
  planBlock: bigint;
  /** How long a stop stays armed. */
  hours: number;
};

export type Swap = {
  id: bigint;
  userId: bigint;
  kind: SwapKind;
  status: SwapStatus;
  tokenIn: SellToken;
  tokenOut: SellToken;
  amountInRaw: bigint;
  quotedOutRaw: bigint;
  minOutRaw: bigint;
  slippageBps: number;
  triggerPrice: string | null;
  planBlock: bigint;
  planHash: string;
  approvalExpiresAt: Date;
  expiresAt: Date;
  amountOutRaw: bigint | null;
  txHash: string | null;
  error: string | null;
  executedAt: Date | null;
};

export type SwapClaim = { ok: true; swap: Swap } | { ok: false; message: string };

export type SwapResult =
  | { status: "done"; amountOutRaw: bigint; hash: string }
  | { status: "failed"; message: string }
  | { status: "uncertain"; message: string };

export type StopSummary = { checked: number; triggered: number; expired: number };
