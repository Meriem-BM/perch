import type { Address } from "viem";

import type { Db } from "@perch/db";

import type { WalletRef } from "./types.ts";

export async function findUserWallet(db: Db, userId: bigint): Promise<WalletRef | null> {
  const row = await db
    .selectFrom("users")
    .select(["turnkey_wallet_id", "address"])
    .where("id", "=", userId)
    .where("turnkey_wallet_id", "is not", null)
    .executeTakeFirst();
  return row?.turnkey_wallet_id && row.address ? { walletId: row.turnkey_wallet_id, address: row.address } : null;
}

/** The user's wallet address, or null if they have not run /start yet. */
export async function walletAddressOf(db: Db, userId: bigint): Promise<Address | null> {
  const row = await db.selectFrom("users").select("address").where("id", "=", userId).executeTakeFirst();
  return row?.address ?? null;
}

export async function saveUserWallet(db: Db, userId: bigint, wallet: WalletRef): Promise<void> {
  await db
    .insertInto("users")
    .values({ id: userId, turnkey_wallet_id: wallet.walletId, address: wallet.address })
    .onConflict((oc) =>
      oc.column("id").doUpdateSet((eb) => ({
        turnkey_wallet_id: eb.ref("excluded.turnkey_wallet_id"),
        address: eb.ref("excluded.address"),
      })),
    )
    .execute();
}
