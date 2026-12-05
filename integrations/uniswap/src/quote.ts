import type { PublicClient } from "viem";

import { quoterV2Abi } from "@perch/contracts";

import { TEST_POOL, type Token, UNISWAP } from "./constants.ts";

export type Quote = { amountIn: bigint; amountOut: bigint; sqrtPriceX96After: bigint; blockNumber: bigint };

/**
 * What swapping `amountIn` of `tokenIn` in the test pool would return at `blockNumber`, from
 * Uniswap's QuoterV2 (a simulated swap, nothing sent). Throws when the pool cannot fill it.
 */
export async function quoteExactInput(
  client: PublicClient,
  tokenIn: Token,
  amountIn: bigint,
  blockNumber: bigint,
): Promise<Quote> {
  const tokenOut = tokenIn.address === TEST_POOL.token0.address ? TEST_POOL.token1 : TEST_POOL.token0;
  const { result } = await client.simulateContract({
    address: UNISWAP.quoterV2,
    abi: quoterV2Abi,
    functionName: "quoteExactInputSingle",
    args: [
      { tokenIn: tokenIn.address, tokenOut: tokenOut.address, amountIn, fee: TEST_POOL.fee, sqrtPriceLimitX96: 0n },
    ],
    blockNumber,
  });
  const [amountOut, sqrtPriceX96After] = result;
  return { amountIn, amountOut, sqrtPriceX96After, blockNumber };
}
