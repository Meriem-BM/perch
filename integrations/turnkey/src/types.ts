import type { Address, LocalAccount } from "viem";

export type WalletRef = { walletId: string; address: Address };

/** What Perch needs from a key custodian (Turnkey in production, test keys in tests). */
export interface WalletProvider {
  findByName(name: string): Promise<WalletRef | null>;
  create(name: string): Promise<WalletRef>;
  /** A signer for an address the custodian holds. Perch never sees the key. */
  account(address: Address): Promise<LocalAccount>;
}
