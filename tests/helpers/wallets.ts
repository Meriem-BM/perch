import { type Address, getAddress, type LocalAccount } from "viem";

import type { WalletProvider } from "@perch/services/wallets";

/** A wallet provider backed by local test keys (anvil's public dev keys), standing in for Turnkey. */
export function testKeyWallets(accounts: readonly LocalAccount[]): WalletProvider {
  const byAddress = new Map(accounts.map((account) => [getAddress(account.address), account]));
  return {
    findByName: () => Promise.resolve(null),
    create: () => Promise.reject(new Error("not used")),
    account(address: Address) {
      const account = byAddress.get(getAddress(address));
      return account ? Promise.resolve(account) : Promise.reject(new Error(`no test key for ${address}`));
    },
  };
}
