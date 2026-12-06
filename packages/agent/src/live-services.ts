import type { PublicClient } from "viem";

import type { Db } from "@perch/db";
import { activeAlerts, cancelAlert, createAlert } from "@perch/services/alerts";
import { historyOf } from "@perch/services/insights";
import { currentOrder, getOrder, hasActiveOrder, insertProposal, planHash } from "@perch/services/orders";
import { readReferencePrice } from "@perch/services/reference-price";
import { activeStop, getSwap, insertSwapProposal, swapPlanHash } from "@perch/services/swaps";
import { readBalances, walletAddressOf } from "@perch/services/wallets";
import {
  quoteExactInput,
  readPoolPriceAt,
  readPoolSwaps,
  readPosition,
  readTestPool,
  TOKENS,
  uncollectedFees,
} from "@perch/uniswap";

import type { AgentServices } from "./services.ts";

export function liveAgentServices(db: Db, client: PublicClient): AgentServices {
  return {
    walletOf: (userId) => walletAddressOf(db, userId),
    balances: (address) => readBalances(client, address),
    pool: () => readTestPool(client),
    positionLiquidity: async (tokenId, blockNumber) => (await readPosition(client, tokenId, blockNumber)).liquidity,
    positionFees: async (tokenId) => {
      const fees = await uncollectedFees(client, tokenId);
      return { usdcRaw: fees.amount0, linkRaw: fees.amount1 };
    },
    hasActiveOrder: (userId) => hasActiveOrder(db, userId),
    currentOrder: (userId) => currentOrder(db, userId),
    getOrder: (orderId) => getOrder(db, orderId),
    saveProposal: (userId, plan) => insertProposal(db, userId, plan, planHash(plan, userId)),
    quote: (tokenIn, amountInRaw, blockNumber) => quoteExactInput(client, TOKENS[tokenIn], amountInRaw, blockNumber),
    saveSwapProposal: (userId, plan) => insertSwapProposal(db, userId, plan, swapPlanHash(plan, userId)),
    getSwap: (swapId) => getSwap(db, swapId),
    activeStop: (userId) => activeStop(db, userId),
    poolSwaps: (pool, fromBlock, toBlock) => readPoolSwaps(client, pool, fromBlock, toBlock),
    poolPriceAt: (pool, blockNumber) => readPoolPriceAt(client, pool, blockNumber),
    referencePrice: () => readReferencePrice(client),
    createAlert: async (userId, price) => {
      const pool = await readTestPool(client);
      return pool ? createAlert(db, userId, price, pool) : { ok: false, reason: "The test pool can't be read." };
    },
    activeAlerts: (userId) => activeAlerts(db, userId),
    cancelAlert: (userId, alertId) => cancelAlert(db, userId, alertId),
    history: (userId, limit) => historyOf(db, userId, limit),
  };
}
