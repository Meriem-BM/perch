// Demo tool: the operator wallet swaps in the test pool to move LINK to a target price.
// Testnet only. The swap stops exactly at the target through sqrtPriceLimitX96.

import { randomUUID } from "node:crypto";

import { type Address, encodeFunctionData, maxUint256, type PublicClient } from "viem";

import { sendOnce } from "@perch/chain";
import { errorMessage, type Logger } from "@perch/common";
import { erc20Abi, swapRouter02Abi } from "@perch/contracts";
import type { Db } from "@perch/db";
import { MAX_SQRT_RATIO, MIN_SQRT_RATIO, readTestPool, sqrtPriceX96OfRatio, TEST_POOL, UNISWAP } from "@perch/uniswap";

import { usdcPerLink, usdcPerLinkToRatio } from "./orders/index.ts";
import type { WalletProvider } from "./wallets/index.ts";

/** A refusal meant to be shown to the user as is. */
export class MoveError extends Error {
  override name = "MoveError";
}

export type MoveResult = { hash: string; before: string; after: string };

/** The test pool is shared: one move may change the price by at most this much. */
export const MAX_MOVE_PERCENT = 20n;

/**
 * Whether moving from one sqrt price to another changes the LINK price by at most MAX_MOVE_PERCENT.
 * USDC per LINK falls as the sqrt price rises: new / old price = (from / to)^2, compared exactly.
 */
export function withinMoveLimit(fromSqrtPriceX96: bigint, toSqrtPriceX96: bigint): boolean {
  const from = fromSqrtPriceX96 * fromSqrtPriceX96;
  const to = toSqrtPriceX96 * toSqrtPriceX96;
  return 100n * from <= (100n + MAX_MOVE_PERCENT) * to && 100n * from >= (100n - MAX_MOVE_PERCENT) * to;
}
export type PriceMoverDeps = { db: Db; client: PublicClient; wallets: WalletProvider; logger?: Logger };

export async function movePrice(deps: PriceMoverDeps, operator: Address, targetText: string): Promise<MoveResult> {
  let target: bigint;
  try {
    target = sqrtPriceX96OfRatio(usdcPerLinkToRatio(targetText));
  } catch {
    throw new MoveError(`"${targetText}" is not a price.`);
  }
  if (target <= MIN_SQRT_RATIO || target >= MAX_SQRT_RATIO) throw new MoveError("That price is out of range.");
  const pool = await readTestPool(deps.client);
  if (!pool) throw new MoveError("The test pool does not exist yet.");
  if (target === pool.sqrtPriceX96) throw new MoveError("The price is already there.");
  if (!withinMoveLimit(pool.sqrtPriceX96, target)) {
    throw new MoveError(
      `Pick a price within ${MAX_MOVE_PERCENT}% of the current ${usdcPerLink(pool.sqrtPriceX96)} USDC. The test pool is shared with everyone.`,
    );
  }

  // LINK getting more expensive = token1/token0 falling = swap USDC (token0) in.
  const zeroForOne = target < pool.sqrtPriceX96;
  const tokenIn = zeroForOne ? TEST_POOL.token0 : TEST_POOL.token1;
  const tokenOut = zeroForOne ? TEST_POOL.token1 : TEST_POOL.token0;
  // Offer the whole balance; the price limit makes the pool take only what reaching the target needs.
  const balance = await deps.client.readContract({
    address: tokenIn.address,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [operator],
  });
  if (balance === 0n) throw new MoveError(`The operator wallet has no ${tokenIn.symbol} to swap with.`);

  const account = await deps.wallets.account(operator);
  const allowance = await deps.client.readContract({
    address: tokenIn.address,
    abi: erc20Abi,
    functionName: "allowance",
    args: [operator, UNISWAP.swapRouter02],
  });
  if (allowance < balance) {
    const approval = await sendOnce(deps, `operator:router-approve:${tokenIn.symbol}:${randomUUID()}`, account, {
      to: tokenIn.address,
      data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [UNISWAP.swapRouter02, maxUint256] }),
    });
    if (approval.status !== "success") throw new MoveError("Approving the router reverted.");
  }

  let swap;
  try {
    swap = await sendOnce(deps, `testprice:${randomUUID()}`, account, {
      to: UNISWAP.swapRouter02,
      data: encodeFunctionData({
        abi: swapRouter02Abi,
        functionName: "exactInputSingle",
        args: [
          {
            tokenIn: tokenIn.address,
            tokenOut: tokenOut.address,
            fee: TEST_POOL.fee,
            recipient: operator,
            amountIn: balance,
            amountOutMinimum: 0n,
            sqrtPriceLimitX96: target,
          },
        ],
      }),
    });
  } catch (error) {
    // estimateGas failing means the swap would revert: usually no liquidity on the way (pool not seeded).
    if (/revert|execution/i.test(errorMessage(error))) {
      throw new MoveError("The swap would revert. Is the pool seeded with base liquidity (pnpm pool:seed)?");
    }
    throw error;
  }
  if (swap.status !== "success") throw new MoveError(`The swap reverted (${swap.hash}).`);
  const after = await readTestPool(deps.client);
  return {
    hash: swap.hash,
    before: usdcPerLink(pool.sqrtPriceX96),
    after: after ? usdcPerLink(after.sqrtPriceX96) : "unknown",
  };
}
