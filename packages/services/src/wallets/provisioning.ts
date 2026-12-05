import { sql } from "kysely";

import type { Db } from "@perch/db";

import { walletNameFor } from "./constants.ts";
import { findUserWallet, saveUserWallet } from "./repository.ts";
import type { WalletProvider, WalletRef } from "./types.ts";

export type EnsuredWallet = WalletRef & { created: boolean };

/**
 * Returns the user's wallet, creating it on first use.
 * Safe under concurrent /start taps (per-user advisory lock) and crashes (a wallet created in
 * Turnkey but not yet saved is found again by its deterministic name, never created twice).
 */
export async function ensureWallet(db: Db, wallets: WalletProvider, userId: bigint): Promise<EnsuredWallet> {
  const known = await findUserWallet(db, userId);
  if (known) return { ...known, created: false };

  return db.transaction().execute(async (tx) => {
    await sql`select pg_advisory_xact_lock(${userId})`.execute(tx);
    const again = await findUserWallet(tx, userId);
    if (again) return { ...again, created: false };

    const name = walletNameFor(userId);
    const found = await wallets.findByName(name);
    const wallet = found ?? (await wallets.create(name));
    await saveUserWallet(tx, userId, wallet);
    return { ...wallet, created: found === null };
  });
}
