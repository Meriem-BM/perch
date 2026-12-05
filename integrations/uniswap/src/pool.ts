import { type Address, isAddressEqual, type PublicClient, zeroAddress } from "viem";

import { factoryAbi, poolAbi } from "@perch/contracts";

import { TEST_POOL, UNISWAP } from "./constants.ts";
import type { PoolState } from "./types.ts";

/** The test pool's state, read at one block. Null if the pool has not been created or initialized. */
export async function readTestPool(client: PublicClient): Promise<PoolState | null> {
  const blockNumber = await client.getBlockNumber();
  const address = await client.readContract({
    address: UNISWAP.factory,
    abi: factoryAbi,
    functionName: "getPool",
    args: [TEST_POOL.token0.address, TEST_POOL.token1.address, TEST_POOL.fee],
    blockNumber,
  });
  if (isAddressEqual(address, zeroAddress)) return null;
  const [sqrtPriceX96, tick] = await client.readContract({ address, abi: poolAbi, functionName: "slot0", blockNumber });
  if (sqrtPriceX96 === 0n) return null;
  return { address, blockNumber, sqrtPriceX96, tick };
}

/**
 * The pool's sqrtPrice at an earlier block, or null when the RPC no longer keeps that block's
 * state (the public Sepolia node keeps recent blocks only) or the pool did not exist yet.
 */
export async function readPoolPriceAt(
  client: PublicClient,
  pool: Address,
  blockNumber: bigint,
): Promise<bigint | null> {
  try {
    const [sqrtPriceX96] = await client.readContract({
      address: pool,
      abi: poolAbi,
      functionName: "slot0",
      blockNumber,
    });
    return sqrtPriceX96 === 0n ? null : sqrtPriceX96;
  } catch {
    return null;
  }
}
