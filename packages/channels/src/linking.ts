// Account linking: a user asks for a code on one channel and sends it from another account. That
// account then belongs to the user who asked. A code works once, for LINK_CODE_TTL_MINUTES.

import { createHash, randomInt } from "node:crypto";

import { sql } from "kysely";

import { LINK_CODE_TTL_MINUTES } from "@perch/common";
import type { Db } from "@perch/db";

import { LINK_CODE_ALPHABET, LINK_CODE_LENGTH } from "./constants.ts";
import type { ChannelId } from "./types.ts";

const hashOf = (code: string) => createHash("sha256").update(code.trim().toUpperCase()).digest("hex");

/** A new code for `userId`. Earlier unused codes stop working. */
export async function createLinkCode(db: Db, userId: bigint): Promise<string> {
  const code = Array.from(
    { length: LINK_CODE_LENGTH },
    () => LINK_CODE_ALPHABET[randomInt(LINK_CODE_ALPHABET.length)],
  ).join("");
  await db.transaction().execute(async (tx) => {
    await tx.deleteFrom("link_codes").where("user_id", "=", userId).where("used_at", "is", null).execute();
    await tx
      .insertInto("link_codes")
      .values({
        code_hash: hashOf(code),
        user_id: userId,
        expires_at: sql<Date>`now() + make_interval(mins => ${LINK_CODE_TTL_MINUTES})`,
      })
      .execute();
  });
  return code;
}

export type LinkResult =
  | { status: "linked"; userId: bigint }
  | { status: "already_linked" }
  | { status: "invalid_code" }
  /** The account's current user has data (a wallet, orders) that linking would orphan. */
  | { status: "account_in_use" };

/**
 * Moves the account (`channel`, `externalUserId`) to the user who created `code`. `inUse` decides
 * whether the account's current user has data that must not be left behind.
 */
export async function redeemLinkCode(
  db: Db,
  code: string,
  account: { channel: ChannelId; externalUserId: string; currentUserId: bigint },
  inUse: (tx: Db, userId: bigint) => Promise<boolean>,
): Promise<LinkResult> {
  return db.transaction().execute(async (tx): Promise<LinkResult> => {
    const row = await tx
      .selectFrom("link_codes")
      .select("user_id")
      .where("code_hash", "=", hashOf(code))
      .where("used_at", "is", null)
      .where("expires_at", ">", sql<Date>`now()`)
      .forUpdate()
      .executeTakeFirst();
    if (!row) return { status: "invalid_code" };
    if (row.user_id === account.currentUserId) return { status: "already_linked" };
    if (await inUse(tx, account.currentUserId)) return { status: "account_in_use" };
    await tx
      .updateTable("link_codes")
      .set({ used_at: sql`now()` })
      .where("code_hash", "=", hashOf(code))
      .execute();
    await tx
      .updateTable("user_identities")
      .set({ user_id: row.user_id })
      .where("channel", "=", account.channel)
      .where("external_id", "=", account.externalUserId)
      .execute();
    return { status: "linked", userId: row.user_id };
  });
}
