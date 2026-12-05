// Turnkey-backed wallets. Keys are created and used inside Turnkey; Perch only sees addresses.

import { Turnkey } from "@turnkey/sdk-server";
import { createAccount } from "@turnkey/viem";
import { type Address, getAddress } from "viem";

import type { TurnkeyConfig } from "@perch/config";

import type { WalletProvider, WalletRef } from "./types.ts";

const ETHEREUM_ACCOUNT = {
  curve: "CURVE_SECP256K1",
  pathFormat: "PATH_FORMAT_BIP32",
  path: "m/44'/60'/0'/0/0",
  addressFormat: "ADDRESS_FORMAT_ETHEREUM",
} as const;

export class RootKeyError extends Error {
  override name = "RootKeyError";
}

export type TurnkeyWallets = {
  provider: WalletProvider;
  /** Refuses a root-quorum API key: Turnkey policies do not constrain root users. */
  assertNotRoot(): Promise<{ userId: string }>;
};

export function turnkeyWallets(config: TurnkeyConfig): TurnkeyWallets {
  const api = new Turnkey({
    apiBaseUrl: config.baseUrl,
    defaultOrganizationId: config.organizationId,
    apiPublicKey: config.apiPublicKey,
    apiPrivateKey: config.apiPrivateKey,
  }).apiClient();
  const { organizationId } = config;

  async function ethereumAddress(walletId: string): Promise<Address> {
    const { accounts } = await api.getWalletAccounts({ organizationId, walletId });
    const ethereum = accounts.filter((account) => account.addressFormat === "ADDRESS_FORMAT_ETHEREUM");
    const [only] = ethereum;
    if (ethereum.length !== 1 || !only)
      throw new Error(`wallet ${walletId} has ${ethereum.length} Ethereum accounts, expected 1`);
    return getAddress(only.address);
  }

  const provider: WalletProvider = {
    async findByName(name): Promise<WalletRef | null> {
      const { wallets } = await api.getWallets({ organizationId });
      const matches = wallets.filter((wallet) => wallet.walletName === name);
      if (matches.length > 1) throw new Error(`more than one Turnkey wallet named ${name}`);
      const [match] = matches;
      return match ? { walletId: match.walletId, address: await ethereumAddress(match.walletId) } : null;
    },
    async create(name): Promise<WalletRef> {
      const result = await api.createWallet({ organizationId, walletName: name, accounts: [ETHEREUM_ACCOUNT] });
      const [created] = result.addresses;
      if (result.addresses.length !== 1 || !created)
        throw new Error(`createWallet returned ${result.addresses.length} addresses`);
      return { walletId: result.walletId, address: getAddress(created) };
    },
    account(address) {
      return createAccount({ client: api, organizationId, signWith: address, ethereumAddress: address });
    },
  };

  async function assertNotRoot(): Promise<{ userId: string }> {
    const me = await api.getWhoami({ organizationId });
    const { configs } = await api.getOrganizationConfigs({ organizationId });
    if ((configs.quorum?.userIds ?? []).includes(me.userId)) {
      throw new RootKeyError(
        "The Turnkey API key belongs to a root-quorum user, so policies would not apply. Use the non-root API user from docs/turnkey-setup.md.",
      );
    }
    return { userId: me.userId };
  }

  return {
    provider,
    assertNotRoot,
  };
}
