import type { Address, PublicClient } from "viem";

import { erc20Abi } from "@perch/contracts";
import { TOKENS } from "@perch/uniswap";

import type { Balances } from "./types.ts";

/** ETH, USDC and LINK balances read at one block, so they are consistent with each other. */
export async function readBalances(client: PublicClient, address: Address): Promise<Balances> {
  const blockNumber = await client.getBlockNumber();
  const token = (tokenAddress: Address) =>
    client.readContract({
      address: tokenAddress,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [address],
      blockNumber,
    });
  const [eth, usdc, link] = await Promise.all([
    client.getBalance({ address, blockNumber }),
    token(TOKENS.USDC.address),
    token(TOKENS.LINK.address),
  ]);
  return { blockNumber, eth, usdc, link };
}
