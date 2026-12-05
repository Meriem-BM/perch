import type { Address, PublicClient } from "viem";

import { positionManagerAbi } from "@perch/contracts";

import { UNISWAP } from "./constants.ts";
import { MAX_UINT128 } from "./math/constants.ts";
import type { PositionState } from "./types.ts";

/** A position NFT's state, optionally at a given block (to match a pool read). */
export async function readPosition(
  client: PublicClient,
  tokenId: bigint,
  blockNumber?: bigint,
): Promise<PositionState> {
  const position = await client.readContract({
    address: UNISWAP.positionManager,
    abi: positionManagerAbi,
    functionName: "positions",
    args: [tokenId],
    ...(blockNumber === undefined ? {} : { blockNumber }),
  });
  return { operator: position[1], tickLower: position[5], tickUpper: position[6], liquidity: position[7] };
}

export function positionOwner(client: PublicClient, tokenId: bigint): Promise<Address> {
  return client.readContract({
    address: UNISWAP.positionManager,
    abi: positionManagerAbi,
    functionName: "ownerOf",
    args: [tokenId],
  });
}

/** The position's approved operator (ERC-721 getApproved): the worker allowed to close it. */
export function positionOperator(client: PublicClient, tokenId: bigint): Promise<Address> {
  return client.readContract({
    address: UNISWAP.positionManager,
    abi: positionManagerAbi,
    functionName: "getApproved",
    args: [tokenId],
  });
}

/**
 * Trading fees the position has earned and not yet collected, in raw token0 and token1. A
 * simulated collect from the owner: the position manager updates the fees before collecting, and
 * nothing is sent.
 */
export async function uncollectedFees(
  client: PublicClient,
  tokenId: bigint,
): Promise<{ amount0: bigint; amount1: bigint }> {
  const owner = await positionOwner(client, tokenId);
  const { result } = await client.simulateContract({
    address: UNISWAP.positionManager,
    abi: positionManagerAbi,
    functionName: "collect",
    args: [{ tokenId, recipient: owner, amount0Max: MAX_UINT128, amount1Max: MAX_UINT128 }],
    account: owner,
  });
  return { amount0: result[0], amount1: result[1] };
}
