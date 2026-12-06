import { getAddress } from "viem";

import type { WalletProvider, WalletRef } from "@perch/services/wallets";

let walletSeq = 0; // unique across fakes, like real Turnkey IDs
export function fakeTurnkey(): WalletProvider & { created: string[]; byName: Map<string, WalletRef> } {
  const byName = new Map<string, WalletRef>();
  const created: string[] = [];
  return {
    byName,
    created,
    findByName(name) {
      return Promise.resolve(byName.get(name) ?? null);
    },
    async create(name) {
      await new Promise((r) => setTimeout(r, 20)); // widen the race window
      const n = ++walletSeq;
      const ref = { walletId: `w${n}`, address: getAddress(`0x${n.toString(16).padStart(40, "0")}`) };
      byName.set(name, ref);
      created.push(name);
      return ref;
    },
    account: () => Promise.reject(new Error("not used")),
  };
}
