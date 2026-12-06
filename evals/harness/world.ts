// An in-memory Perch for evals and agent tests: real planner math and order rules, no database or
// chain. The pool sits at 15 USDC per LINK (the fork rehearsal state).

import type { Address } from "viem";

import type { AgentServices } from "@perch/agent";
import { alertDirection, MAX_ACTIVE_ALERTS, type PriceAlert } from "@perch/services/alerts";
import { summarizeHistory } from "@perch/services/insights";
import { type Order, type Plan, planHash } from "@perch/services/orders";
import { APPROVAL_WINDOW_MINUTES } from "@perch/services/plans";
import type { ReferencePrice } from "@perch/services/reference-price";
import { spotRatio, type Swap, swapPlanHash, valueAt } from "@perch/services/swaps";
import type { Balances } from "@perch/services/wallets";
import type { PoolState, PoolSwap } from "@perch/uniswap";

export const EVAL_USER = 1001n;
export const EVAL_WALLET: Address = "0x00000000000000000000000000000000000E7a15";
export const EVAL_POOL: PoolState = {
  address: "0x237F043f3623B5a9F9Ea887eF04b4defdB15203f",
  blockNumber: 100n,
  sqrtPriceX96: 20456623597890701708580185464517660n,
  tick: 249242,
};
export const EVAL_BALANCES: Balances = {
  blockNumber: 100n,
  eth: 5n * 10n ** 16n,
  usdc: 50n * 10n ** 6n,
  link: 2n * 10n ** 18n,
};

/** Chainlink's LINK/USD as the fork rehearsal saw it: 7.4626 USD, read 10 minutes after its update. */
export const EVAL_REFERENCE: ReferencePrice = {
  label: "Chainlink LINK/USD",
  answer: 746_268_750n,
  decimals: 8,
  updatedAt: new Date(Date.now() - 10 * 60_000),
};

export type World = {
  services: AgentServices;
  orders: Map<bigint, Order>;
  swaps: Map<bigint, Swap>;
  alerts: Map<bigint, PriceAlert>;
  /** Adds an order directly (for scenarios that start with one open). */
  addOrder(order: Partial<Order> & Pick<Order, "status" | "sellToken" | "tickLower" | "tickUpper">): Order;
};

export function createWorld(
  options: {
    pool?: PoolState | null;
    hasWallet?: boolean;
    positionLiquidity?: bigint;
    /** The pool's trades over the last hours. Default: none. */
    poolSwaps?: PoolSwap[];
    /** The pool's sqrtPrice at any earlier block. Default: unreadable (null). */
    openingSqrtPrice?: bigint;
    /** The outside price. Default EVAL_REFERENCE; null when the feed can't be read. */
    referencePrice?: ReferencePrice | null;
  } = {},
): World {
  const pool = options.pool === undefined ? EVAL_POOL : options.pool;
  const orders = new Map<bigint, Order>();
  const swaps = new Map<bigint, Swap>();
  const alerts = new Map<bigint, PriceAlert>();
  let nextId = 1n;
  const active = (order: Order) => order.status === "approved" || order.status === "open" || order.status === "closing";
  const ofUser = (userId: bigint) => [...orders.values()].filter((order) => order.userId === userId);

  const addOrder: World["addOrder"] = (fields) => {
    const id = nextId++;
    const now = Date.now();
    const order: Order = {
      id,
      userId: EVAL_USER,
      strategy: "range_limit",
      amountInRaw: 25n * 10n ** 16n,
      targetPrice: "16",
      pairedAmountRaw: null,
      expectedOutRaw: 4_004_703n,
      planBlock: 100n,
      planTick: EVAL_POOL.tick,
      planHash: "ab".repeat(32),
      approvalExpiresAt: new Date(now + APPROVAL_WINDOW_MINUTES * 60_000),
      orderExpiresAt: new Date(now + 24 * 3_600_000),
      tokenId: null,
      error: null,
      hours: 24,
      lastFillBps: 0,
      notified: "none",
      expiryPrompted: false,
      closeReason: null,
      closeAttempts: 0,
      received0Raw: null,
      received1Raw: null,
      fees0Raw: null,
      fees1Raw: null,
      closedAt: null,
      ...fields,
    };
    orders.set(id, order);
    return order;
  };

  const services: AgentServices = {
    walletOf: (userId) => Promise.resolve(options.hasWallet === false || userId !== EVAL_USER ? null : EVAL_WALLET),
    balances: () => Promise.resolve(EVAL_BALANCES),
    pool: () => Promise.resolve(pool),
    positionLiquidity: () => Promise.resolve(options.positionLiquidity ?? 0n),
    positionFees: () => Promise.resolve({ usdcRaw: 12_000n, linkRaw: 800_000_000_000_000n }),
    hasActiveOrder: (userId) => Promise.resolve(ofUser(userId).some(active)),
    currentOrder: (userId) => {
      const mine = ofUser(userId).sort((a, b) => Number(b.id - a.id));
      return Promise.resolve(mine.find(active) ?? mine[0] ?? null);
    },
    getOrder: (orderId) => Promise.resolve(orders.get(orderId) ?? null),
    saveProposal(userId, plan: Plan) {
      for (const order of ofUser(userId))
        if (order.status === "proposed") orders.set(order.id, { ...order, status: "cancelled" });
      return Promise.resolve(
        addOrder({ ...plan, userId: userId, status: "proposed", planHash: planHash(plan, userId) }),
      );
    },
    // The pool at spot price minus the 0.05% fee: no price impact in evals.
    quote(tokenIn, amountInRaw, blockNumber) {
      if (!pool) return Promise.reject(new Error("no pool"));
      const amountOut = (valueAt(tokenIn, amountInRaw, spotRatio(pool)) * 9_995n) / 10_000n;
      return Promise.resolve({ amountIn: amountInRaw, amountOut, sqrtPriceX96After: pool.sqrtPriceX96, blockNumber });
    },
    saveSwapProposal(userId, plan) {
      for (const swap of swaps.values())
        if (swap.userId === userId && swap.status === "proposed") swaps.set(swap.id, { ...swap, status: "cancelled" });
      const now = Date.now();
      const swap: Swap = {
        ...plan,
        id: nextId++,
        userId,
        status: "proposed",
        planHash: swapPlanHash(plan, userId),
        approvalExpiresAt: new Date(now + APPROVAL_WINDOW_MINUTES * 60_000),
        expiresAt: new Date(now + plan.hours * 3_600_000),
        amountOutRaw: null,
        txHash: null,
        error: null,
        executedAt: null,
      };
      swaps.set(swap.id, swap);
      return Promise.resolve(swap);
    },
    getSwap: (swapId) => Promise.resolve(swaps.get(swapId) ?? null),
    activeStop: (userId) =>
      Promise.resolve(
        [...swaps.values()].find(
          (swap) => swap.userId === userId && swap.kind === "stop" && ["approved", "armed"].includes(swap.status),
        ) ?? null,
      ),
    poolSwaps: (_pool, fromBlock, toBlock) =>
      Promise.resolve(
        (options.poolSwaps ?? []).filter((swap) => swap.blockNumber >= fromBlock && swap.blockNumber <= toBlock),
      ),
    poolPriceAt: () => Promise.resolve(options.openingSqrtPrice ?? null),
    createAlert: (userId, price) => {
      const direction = pool ? alertDirection(price, pool) : null;
      if (!direction) return Promise.resolve({ ok: false, reason: `LINK is at ${price} USDC right now.` });
      if ([...alerts.values()].filter((alert) => alert.userId === userId).length >= MAX_ACTIVE_ALERTS) {
        return Promise.resolve({
          ok: false,
          reason: `You already have ${MAX_ACTIVE_ALERTS} alerts. Cancel one first.`,
        });
      }
      const alert = { id: nextId++, userId, price, direction, expiresAt: new Date(Date.now() + 7 * 86_400_000) };
      alerts.set(alert.id, alert);
      return Promise.resolve({ ok: true, alert });
    },
    activeAlerts: (userId) => Promise.resolve([...alerts.values()].filter((alert) => alert.userId === userId)),
    cancelAlert: (userId, alertId) => Promise.resolve(alerts.get(alertId)?.userId === userId && alerts.delete(alertId)),
    referencePrice: () =>
      Promise.resolve(options.referencePrice === undefined ? EVAL_REFERENCE : options.referencePrice),
    history: (userId, limit) => {
      const newest = <T extends { id: bigint; userId: bigint }>(items: Iterable<T>) =>
        [...items]
          .filter((item) => item.userId === userId)
          .sort((a, b) => Number(b.id - a.id))
          .slice(0, limit);
      const settledOrPast = [...orders.values()].filter((order) => !["proposed", "cancelled"].includes(order.status));
      return Promise.resolve(summarizeHistory(newest(settledOrPast), newest(swaps.values())));
    },
  };
  return { services, orders, swaps, alerts, addOrder };
}
