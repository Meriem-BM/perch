import type { PublicClient } from "viem";

import type { Logger } from "@perch/common";
import type { Db } from "@perch/db";

import type { WalletProvider } from "../wallets/index.ts";
import type { Worker } from "../workers/index.ts";
import type { StrategyId } from "./strategies.ts";

export type SellToken = "USDC" | "LINK";
export type OrderStatus = "proposed" | "cancelled" | "approved" | "open" | "failed" | "closing" | "closed" | "expired";
export type CloseReason = "filled" | "user" | "expired";
export type NoticeState = "none" | "started" | "half" | "reversed" | "out_of_range";

export type PlanInput = { sellToken: SellToken; amount: string; targetPrice: string; hours: number };

export type LiquidityInput = { token: SellToken; amount: string; lowPrice: string; highPrice: string; hours: number };

/** An order plan. Every number is computed by code from a pool read, never by the model. */
export type Plan = {
  strategy: StrategyId;
  /** The token whose amount the user gave (for a range order, the one sold). */
  sellToken: SellToken;
  buyToken: SellToken;
  amountInRaw: bigint;
  /** Range orders: the user's words, USDC per LINK, decimal string. Null for liquidity. */
  targetPrice: string | null;
  /** Liquidity: the other token's deposit for that amount at the plan price. Null for range orders. */
  pairedAmountRaw: bigint | null;
  tickLower: number;
  tickUpper: number;
  /** Range orders: what a full fill returns, before fees. Liquidity: the paired amount. */
  expectedOutRaw: bigint;
  planBlock: bigint;
  planTick: number;
  hours: number;
};

export type Order = {
  id: bigint;
  userId: bigint;
  status: OrderStatus;
  strategy: StrategyId;
  sellToken: SellToken;
  amountInRaw: bigint;
  targetPrice: string | null;
  pairedAmountRaw: bigint | null;
  tickLower: number;
  tickUpper: number;
  expectedOutRaw: bigint;
  planBlock: bigint;
  planTick: number;
  planHash: string;
  approvalExpiresAt: Date;
  orderExpiresAt: Date;
  tokenId: bigint | null;
  error: string | null;
  hours: number;
  lastFillBps: number;
  notified: NoticeState;
  expiryPrompted: boolean;
  closeReason: CloseReason | null;
  closeAttempts: number;
  received0Raw: bigint | null;
  received1Raw: bigint | null;
  fees0Raw: bigint | null;
  fees1Raw: bigint | null;
  closedAt: Date | null;
};

export type Fill = { fillBps: number; fullyCrossed: boolean; sellLeft: bigint; bought: bigint };

/** What order execution needs. `worker` is the acting process: it must hold the orders lease. */
export type OrderDeps = { db: Db; client: PublicClient; wallets: WalletProvider; worker: Worker; logger: Logger };

export type ClaimResult = { ok: true; order: Order } | { ok: false; message: string };

export type PlaceResult =
  | { status: "open"; tokenId: bigint; mintHash: string; approveHashes: string[] }
  | { status: "failed"; message: string }
  | { status: "uncertain"; message: string };

export type CloseResult = "closed" | "reopened" | "retry" | "failed" | "uncertain" | "skipped";

export type WatchSummary = { checked: number; closed: number; notified: number };
