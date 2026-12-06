// Anvil cheat codes for fork tests. Never used against a real network.

import { type Address, encodeAbiParameters, keccak256, type PublicClient, toHex } from "viem";

import { BALANCE_SLOT, TOKENS, type TokenSymbol } from "@perch/uniswap";

type AnvilMethod =
  "anvil_setStorageAt" | "anvil_setBalance" | "anvil_impersonateAccount" | "evm_snapshot" | "evm_revert";

function anvil(client: PublicClient, method: AnvilMethod, params: unknown[]): Promise<unknown> {
  return client.request({ method: method as never, params: params as never });
}

/** Sets an ERC-20 balance by writing the token's balance mapping slot. */
export async function setTokenBalance(
  client: PublicClient,
  token: TokenSymbol,
  holder: Address,
  amount: bigint,
): Promise<void> {
  const slot = keccak256(
    encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [holder, BALANCE_SLOT[token]]),
  );
  await anvil(client, "anvil_setStorageAt", [TOKENS[token].address, slot, toHex(amount, { size: 32 })]);
}

export async function setEthBalance(client: PublicClient, holder: Address, wei: bigint): Promise<void> {
  await anvil(client, "anvil_setBalance", [holder, toHex(wei)]);
}

export async function impersonate(client: PublicClient, address: Address): Promise<void> {
  await anvil(client, "anvil_impersonateAccount", [address]);
}

/**
 * Saves the fork's state and returns a function that restores it, so a test file leaves the
 * chain as it found it (the fork test files share one anvil).
 */
export async function snapshot(client: PublicClient): Promise<() => Promise<void>> {
  const id = await anvil(client, "evm_snapshot", []);
  return async () => {
    if ((await anvil(client, "evm_revert", [id])) !== true) throw new Error("evm_revert failed");
  };
}
