import type { Address } from "viem";

export type PoolState = { address: Address; blockNumber: bigint; sqrtPriceX96: bigint; tick: number };

export type PositionState = { operator: Address; tickLower: number; tickUpper: number; liquidity: bigint };
