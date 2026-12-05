// The pool's Swap events: its trading history, read from logs (no archive node needed).

import type { Address, PublicClient } from "viem";

import { poolAbi } from "@perch/contracts";

/** One trade. Amounts are the pool's side: positive went in, negative came out. Price is after the trade. */
export type PoolSwap = { blockNumber: bigint; amount0: bigint; amount1: bigint; sqrtPriceX96: bigint };

/** Public RPCs cap the block range of one log query; this stays under the common limits. */
const LOG_CHUNK_BLOCKS = 5_000n;

/** Every swap in the pool from `fromBlock` to `toBlock` inclusive, oldest first. */
export async function readPoolSwaps(
  client: PublicClient,
  pool: Address,
  fromBlock: bigint,
  toBlock: bigint,
): Promise<PoolSwap[]> {
  const swaps: PoolSwap[] = [];
  for (let start = fromBlock; start <= toBlock; start += LOG_CHUNK_BLOCKS) {
    const end = start + LOG_CHUNK_BLOCKS - 1n < toBlock ? start + LOG_CHUNK_BLOCKS - 1n : toBlock;
    const logs = await client.getContractEvents({
      address: pool,
      abi: poolAbi,
      eventName: "Swap",
      fromBlock: start,
      toBlock: end,
      strict: true,
    });
    for (const log of logs) {
      swaps.push({
        blockNumber: log.blockNumber,
        amount0: log.args.amount0,
        amount1: log.args.amount1,
        sqrtPriceX96: log.args.sqrtPriceX96,
      });
    }
  }
  return swaps;
}
