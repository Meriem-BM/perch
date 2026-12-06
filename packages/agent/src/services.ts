// What the Perch agent's tools may read and write. The live implementation talks to Postgres and
// the chain; evals and tests use an in-memory one. Tools never touch SQL or RPC directly.

import type { Address } from "viem";

import type { AlertResult, PriceAlert } from "@perch/services/alerts";
import type { History } from "@perch/services/insights";
import type { Order, Plan, SellToken } from "@perch/services/orders";
import type { ReferencePrice } from "@perch/services/reference-price";
import type { Swap, SwapPlan } from "@perch/services/swaps";
import type { Balances } from "@perch/services/wallets";
import type { PoolState, PoolSwap, Quote } from "@perch/uniswap";

export interface AgentServices {
  walletOf(userId: bigint): Promise<Address | null>;
  balances(address: Address): Promise<Balances>;
  /** The test pool at the latest block, or null if it does not exist. */
  pool(): Promise<PoolState | null>;
  /** A position's liquidity at `blockNumber` (to match a pool read). */
  positionLiquidity(tokenId: bigint, blockNumber: bigint): Promise<bigint>;
  /** Fees a position has earned and not collected yet (raw USDC, raw LINK). Read-only. */
  positionFees(tokenId: bigint): Promise<{ usdcRaw: bigint; linkRaw: bigint }>;
  hasActiveOrder(userId: bigint): Promise<boolean>;
  currentOrder(userId: bigint): Promise<Order | null>;
  getOrder(orderId: bigint): Promise<Order | null>;
  /** Stores a plan as the user's proposal (replacing an older unapproved one). */
  saveProposal(userId: bigint, plan: Plan): Promise<Order>;
  /** Uniswap's quote for selling `amountInRaw` of `tokenIn` at `blockNumber`. Throws when the pool cannot fill it. */
  quote(tokenIn: SellToken, amountInRaw: bigint, blockNumber: bigint): Promise<Quote>;
  /** Stores a swap plan as the user's swap proposal (replacing an older unapproved one). */
  saveSwapProposal(userId: bigint, plan: SwapPlan): Promise<Swap>;
  getSwap(swapId: bigint): Promise<Swap | null>;
  /** The user's armed stop-loss, if any. */
  activeStop(userId: bigint): Promise<Swap | null>;
  /** Trades in the test pool from `fromBlock` to `toBlock`, oldest first. */
  poolSwaps(pool: Address, fromBlock: bigint, toBlock: bigint): Promise<PoolSwap[]>;
  /** The pool's sqrtPrice at an earlier block; null when that block's state can't be read. */
  poolPriceAt(pool: Address, blockNumber: bigint): Promise<bigint | null>;
  /** Sets a price alert (trades nothing); refused when it is the price now or the user has too many. */
  createAlert(userId: bigint, price: string): Promise<AlertResult>;
  activeAlerts(userId: bigint): Promise<PriceAlert[]>;
  /** False when the user has no such active alert. */
  cancelAlert(userId: bigint, alertId: bigint): Promise<boolean>;
  /** LINK's price outside the test pool (Chainlink LINK/USD), or null when it can't be read. */
  referencePrice(): Promise<ReferencePrice | null>;
  /** The user's recent orders and swaps, with how they turned out. */
  history(userId: bigint, limit: number): Promise<History>;
}
